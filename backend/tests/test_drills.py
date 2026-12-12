from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from asktolearn.api.drills import first_input
from asktolearn.app import create_app
from asktolearn.config import Settings
from asktolearn.services.drills import Answer, Drill, Report, Round, Start, Transfer, demo_exercise
from asktolearn.services.learning import LearningStore

URL = "/learning/drills"
ANSWER = {"choice": 0, "changes": 1, "elapsed_ms": 4500, "level": 2}


def client_for(path: Path) -> TestClient:
    return TestClient(create_app(Settings(memory_enabled=True, memory_path=path)))


def test_demo_persists_but_never_grades(tmp_path: Path) -> None:
    path = tmp_path / "data.db"
    client = client_for(path)
    assert client.post(URL, json={"topic": "极限"}).status_code == 409
    drill = client.post(URL, json={"demo": True}).json()
    assert not {"answer", "explanation", "correct"}.intersection(drill["rounds"][0])
    url = f"{URL}/{drill['id']}"
    assert client.post(f"{url}/1/reflect", json={"reasoning": ""}).status_code == 409
    assert client.post(f"{url}/1/answer", json={**ANSWER, "choice": 4}).status_code == 422
    for number in (1, 2):
        client.post(f"{url}/{number}/answer", json=ANSWER).raise_for_status()
        client = client_for(path)
        current = client.get(URL).json()["items"][0]["rounds"][-1]
        assert current["attempt"] == ANSWER
        assert "explanation" not in current
        client.post(f"{url}/{number}/reflect", json={"reasoning": ""}).raise_for_status()
    assert client.get(URL).json()["items"][0]["next_step"]
    assert LearningStore(path).stats().attempts == 0
    assert client.delete(url).status_code == 204
    assert client.get(URL).json()["items"] == []


def test_history_pages_are_newest_first_and_do_not_overlap(tmp_path: Path) -> None:
    client = client_for(tmp_path / "data.db")
    ids = [client.post(URL, json={"demo": True}).json()["id"] for _ in range(21)]
    first = client.get(URL).json()
    last = client.get(URL, params={"offset": 20}).json()
    assert first["has_more"] and not last["has_more"]
    assert len(first["items"]) == 20
    assert [d["id"] for d in first["items"] + last["items"]] == ids[::-1]
    assert client.get(URL, params={"offset": -1}).status_code == 422
    first = client.get(URL, params={"first": ids[0]}).json()
    last = client.get(URL, params={"offset": 20, "first": ids[0]}).json()
    assert [d["id"] for d in first["items"] + last["items"]] == [ids[0], *ids[:0:-1]]
    summary = client.get(f"{URL}/focus").json()
    assert summary["resume"]["id"] == ids[-1] and not summary["retry"]


def test_confidence_self_review_and_next_practice(tmp_path: Path) -> None:
    path = tmp_path / "data.db"
    client = client_for(path)
    learning = LearningStore(path)
    choice = {"choice": 0, "level": 0, "changes": 0, "elapsed_ms": 7000}
    assert not Answer.model_validate(choice).supported
    assert Answer.model_validate({**choice, "confidence": "unsure"}).supported
    assert Answer.model_validate({**choice, "confidence": "guess"}).supported
    assert not Answer.model_validate({**choice, "confidence": "sure"}).supported
    for index, (topic, confidence, selected) in enumerate(
        [("极限", "sure", 1), ("级数", "guess", 0), ("极限", "sure", 0)]
    ):
        drill = Drill(
            topic=topic, source="摘录", excerpt="原始选段", rounds=[Round(exercise=demo_exercise())]
        )
        assert learning.save_drill(drill)
        url = f"{URL}/{drill.id}/1"
        assert client.post(f"{url}/finish", json={"reasoning": ""}).status_code == 409
        assert client.post(f"{url}/answer", json={**choice, "confidence": "bad"}).status_code == 422
        response = client.post(
            f"{url}/answer", json={**choice, "choice": selected, "confidence": confidence}
        ).json()
        assert "answer" not in response["rounds"][0]
        summary = client.get(f"{URL}/focus").json()
        assert summary["resume"]["reflect"] and "原始选段" not in str(summary)
        assert topic not in [item["topic"] for item in summary["retry"]]
        body = {"reasoning": "核对条件"}
        with patch("asktolearn.api.drills.run_once") as model:
            report = client.post(f"{url}/finish", json=body).json()
            assert report["self_review"] and report["rounds"][0]["explanation"]
            assert client.post(f"{url}/finish", json=body).json() == report
            assert client.post(f"{url}/reflect", json=body).json() == report
            model.assert_not_called()
        assert not Drill.model_validate_json(learning.drill_states(drill.id)[0]).excerpt
        assert confidence in first_input(learning, Start(topic=topic))
        assert learning.stats().attempts == index + 1
        if index == 1:
            assert [item["topic"] for item in client.get(f"{URL}/focus").json()["retry"]] == [
                "极限",
                "级数",
            ]
    assert client.get(f"{URL}/focus").json() == {
        "resume": None,
        "retry": [{"topic": "级数", "reason": "猜对了"}],
    }


def test_drill_uses_evidence_and_grades_once(tmp_path: Path) -> None:
    path = tmp_path / "data.db"
    client = client_for(path)
    learning = LearningStore(path)
    model = AsyncMock(
        side_effect=[
            demo_exercise(),
            TimeoutError(),
            Transfer(pattern="概念混淆", feedback="注意分母", exercise=demo_exercise(True)),
            Report(pattern="思路正确", feedback="能辨别不同基数", next_step="换一个基数再练一次"),
        ]
    )
    with (
        patch("asktolearn.api.drills.run_once", model),
        patch("asktolearn.api.drills.OFFLINE_MODEL", "fake"),
    ):
        result = client.post(
            URL, json={"excerpt": "增长率是相对原值的比率", "source": "讲义第 4 页"}
        ).json()
        assert "讲义第 4 页" in model.call_args.kwargs["prompt"]
        assert "excerpt" not in result
        url = f"{URL}/{result['id']}"
        for i in (1, 2):
            quiz = Drill.model_validate_json(learning.drill_states()[0]).rounds[-1].exercise
            choice = quiz.answer if i == 2 else (quiz.answer + 1) % len(quiz.options)
            answer = client.post(
                f"{url}/{i}/answer",
                json={**ANSWER, "choice": choice, "correct": True, "confidence": "sure"},
            ).json()
            assert answer["rounds"][-1]["correct"] == (i == 2)
            assert client.post(f"{url}/{i}/answer", json=ANSWER).json() == answer
            if i == 1:
                assert client.post(f"{url}/1/reflect", json={"reasoning": ""}).status_code == 503
                assert client.get(URL).json()["items"][0] == answer
            response = client.post(f"{url}/{i}/reflect", json={"reasoning": "我用原值当分母"})
            response.raise_for_status()
            prompt = model.call_args.kwargs["prompt"]
            assert "我用原值当分母" in prompt and quiz.hints[1] in prompt
            assert '"confidence": "sure"' in prompt
            assert "增长率是相对原值的比率" in prompt
    drill = Drill.model_validate_json(learning.drill_states()[0])
    assert not drill.excerpt and drill.next_step
    prompt = first_input(learning, Start(topic=drill.topic))
    assert "我用原值当分母" in prompt and "hint_level" in prompt
    assert "能辨别不同基数" not in prompt
    assert learning.stats().attempts == 2
    assert learning.stats().correct == 1
    assert learning.open_mistakes() == 1
    assert not learning.save_drill(drill)
    assert learning.stats().attempts == 2


def test_drills_require_learning() -> None:
    assert TestClient(create_app(Settings(memory_enabled=False))).get(URL).status_code == 501
