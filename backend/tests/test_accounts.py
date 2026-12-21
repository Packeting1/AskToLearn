"""用户系统：邮箱主键、图形验证码、注册 / 登录、头像和后端按用户隔离。"""

from pathlib import Path
from typing import Any, cast

import pytest
from fastapi.testclient import TestClient
from redis import Redis

from asktolearn.app import create_app
from asktolearn.bank.models import Attempt, ImportedPaper, ImportedQuestion, ImportedSection
from asktolearn.bank.store import BankStore
from asktolearn.config import OFFLINE_MODEL, Settings
from asktolearn.services.user_context import clear_current_user_key, set_current_user_key
from asktolearn.services.users import UserStore, normalize_email


class FakeRedis:
    """只实现用户系统用到的 Redis 命令；验证码和会话必须有 Redis，测试用它替代外部服务。"""

    def __init__(self) -> None:
        self.values: dict[str, str] = {}
        self.ttls: dict[str, int] = {}

    def setex(self, key: str, ttl: int, value: str) -> bool:
        self.values[key] = value
        self.ttls[key] = ttl
        return True

    def getdel(self, key: str) -> str | None:
        self.ttls.pop(key, None)
        return self.values.pop(key, None)

    def get(self, key: str) -> str | None:
        return self.values.get(key)

    def delete(self, key: str) -> int:
        self.ttls.pop(key, None)
        return 1 if self.values.pop(key, None) is not None else 0


def _client(tmp_path: Path) -> tuple[TestClient, Path]:
    users_path = tmp_path / "users.db"
    settings = Settings(
        llm_model=OFFLINE_MODEL,
        users_path=users_path,
        memory_enabled=True,
        memory_path=tmp_path / "memory.db",
    )
    fake = FakeRedis()
    users = UserStore(users_path, redis_client=cast(Redis, fake))
    client = TestClient(create_app(settings, users=users))
    client.app.state.test_redis = fake  # type: ignore[reportAttributeAccessIssue]
    return client, users_path


def _captcha(client: TestClient, users_path: Path) -> tuple[str, str]:
    del users_path  # 验证码现在只存在 Redis；保留参数让调用点一致。
    response = client.get("/auth/captcha")
    assert response.status_code == 200
    body = response.json()
    assert body["image"].startswith("data:image/png;base64,")
    fake = cast(FakeRedis, cast(Any, client.app).state.test_redis)
    answer = fake.values.get(f"asktolearn:captcha:{body['id']}")
    assert isinstance(answer, str)
    return str(body["id"]), answer


def _register(
    client: TestClient,
    users_path: Path,
    *,
    email: str = "alice@example.com",
    password: str = "password123",
    nickname: str = "小艾",
    avatar: str = "HumanFace.png",
) -> dict[str, object]:
    captcha_id, answer = _captcha(client, users_path)
    response = client.post(
        "/auth/register",
        json={
            "email": email,
            "password": password,
            "captcha_id": captcha_id,
            "captcha_code": answer.lower(),
            "nickname": nickname,
            "avatar": avatar,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_avatars_are_served_from_backend_static_files(tmp_path: Path) -> None:
    client, _ = _client(tmp_path)
    body = client.get("/auth/avatars").json()
    assert "HumanFace.png" in body["avatars"]
    assert body["url_prefix"] == "/avatars/"

    image = client.get("/avatars/HumanFace.png")
    assert image.status_code == 200
    assert image.headers["content-type"] == "image/png"
    assert image.content.startswith(b"\x89PNG")


def test_register_validates_fields_captcha_and_duplicate_email(tmp_path: Path) -> None:
    client, users_path = _client(tmp_path)
    captcha_id, answer = _captcha(client, users_path)

    bad = client.post(
        "/auth/register",
        json={
            "email": "not-an-email",
            "password": "password123",
            "captcha_id": captcha_id,
            "captcha_code": answer,
            "nickname": "昵称",
            "avatar": "HumanFace.png",
        },
    )
    assert bad.status_code == 422

    # 验证码用错一次就作废
    wrong = client.post(
        "/auth/register",
        json={
            "email": "alice@example.com",
            "password": "password123",
            "captcha_id": captcha_id,
            "captcha_code": "0000",
            "nickname": "昵称",
            "avatar": "HumanFace.png",
        },
    )
    assert wrong.status_code == 422
    reused = client.post(
        "/auth/register",
        json={
            "email": "alice@example.com",
            "password": "password123",
            "captcha_id": captcha_id,
            "captcha_code": answer,
            "nickname": "昵称",
            "avatar": "HumanFace.png",
        },
    )
    assert reused.status_code == 422

    captcha_id, answer = _captcha(client, users_path)
    bad_avatar = client.post(
        "/auth/register",
        json={
            "email": "alice@example.com",
            "password": "password123",
            "captcha_id": captcha_id,
            "captcha_code": answer,
            "nickname": "昵称",
            "avatar": "../secret.png",
        },
    )
    assert bad_avatar.status_code == 422

    first = _register(client, users_path, email="  Alice@Example.COM ")
    assert first["user"]["email"] == "alice@example.com"  # type: ignore[index]
    assert first["user"]["nickname"] == "小艾"  # type: ignore[index]
    assert first["user"]["avatar"] == "HumanFace.png"  # type: ignore[index]
    assert first["user"]["created_at"]  # type: ignore[index]
    assert first["token"]

    duplicate = client.post(
        "/auth/register",
        json={
            "email": "ALICE@example.com",
            "password": "password456",
            "captcha_id": _captcha(client, users_path)[0],
            "captcha_code": "x",
            "nickname": "另一个",
            "avatar": "BeeFace.png",
        },
    )
    assert duplicate.status_code == 422  # 验证码先失败；换真实验证码才到重复邮箱
    captcha_id, answer = _captcha(client, users_path)
    again = client.post(
        "/auth/register",
        json={
            "email": "ALICE@example.com",
            "password": "password456",
            "captcha_id": captcha_id,
            "captcha_code": answer,
            "nickname": "另一个",
            "avatar": "BeeFace.png",
        },
    )
    assert again.status_code == 409


def test_login_me_logout_and_password_errors(tmp_path: Path) -> None:
    client, users_path = _client(tmp_path)
    _register(client, users_path)

    bad = client.post(
        "/auth/login", json={"email": "alice@example.com", "password": "wrong-pass"}
    )
    assert bad.status_code == 401
    missing = client.post(
        "/auth/login", json={"email": "nobody@example.com", "password": "password123"}
    )
    assert missing.status_code == 401

    login = client.post(
        "/auth/login", json={"email": " ALICE@example.com ", "password": "password123"}
    )
    assert login.status_code == 200
    token = login.json()["token"]
    assert login.json()["user"]["nickname"] == "小艾"

    me = client.get("/auth/me", headers=_auth(token))
    assert me.status_code == 200
    assert me.json()["email"] == "alice@example.com"
    assert client.get("/auth/me").status_code == 401

    # 注册时的会话也能用
    assert client.get("/learning", headers=_auth(token)).status_code == 200
    assert client.post("/auth/logout", headers=_auth(token)).status_code == 204
    assert client.get("/auth/me", headers=_auth(token)).status_code == 401


def test_user_endpoints_require_login_and_public_endpoints_need_no_token(tmp_path: Path) -> None:
    client, users_path = _client(tmp_path)

    # 公开探测和头像仍可访问，不需要任何全局访问令牌
    assert client.get("/health").status_code == 200
    assert client.get("/auth/avatars").status_code == 200
    assert client.get("/auth/captcha").status_code == 200
    assert client.get("/learning").status_code == 401
    assert client.get("/bank/papers").status_code == 401

    registered = _register(
        client,
        users_path,
        email="bob@example.com",
        nickname="Bob",
        avatar="PlayerSteveFace.png",
    )
    token = str(registered["token"])
    assert client.get("/learning", headers=_auth(token)).status_code == 200
    assert client.get("/auth/me", headers=_auth(token)).json()["email"] == "bob@example.com"
    # 伪造或过期的会话不能过
    assert client.get("/learning", headers=_auth("not-a-session")).status_code == 401


def test_change_own_password_requires_current_password_and_updates_login(tmp_path: Path) -> None:
    client, users_path = _client(tmp_path)
    registered = _register(client, users_path, password="old-password")
    headers = _auth(str(registered["token"]))

    assert (
        client.post(
            "/auth/change-password",
            json={"current_password": "old-password", "new_password": "new-password"},
        ).status_code
        == 401
    )
    wrong = client.post(
        "/auth/change-password",
        headers=headers,
        json={"current_password": "bad-password", "new_password": "new-password"},
    )
    assert wrong.status_code == 422
    assert "当前密码不正确" in wrong.json()["detail"]

    short = client.post(
        "/auth/change-password",
        headers=headers,
        json={"current_password": "old-password", "new_password": "short"},
    )
    assert short.status_code == 422
    same = client.post(
        "/auth/change-password",
        headers=headers,
        json={"current_password": "old-password", "new_password": "old-password"},
    )
    assert same.status_code == 422

    changed = client.post(
        "/auth/change-password",
        headers=headers,
        json={"current_password": "old-password", "new_password": "new-password"},
    )
    assert changed.status_code == 204
    assert (
        client.post(
            "/auth/login", json={"email": "alice@example.com", "password": "old-password"}
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/auth/login", json={"email": "alice@example.com", "password": "new-password"}
        ).status_code
        == 200
    )
    assert client.post(
        "/auth/change-password",
        headers=headers,
        json={"current_password": "new-password", "new_password": "another-password"},
    ).status_code == 204


def test_different_users_have_isolated_memory_and_learning_files(tmp_path: Path) -> None:
    client, users_path = _client(tmp_path)
    alice = _register(client, users_path, email="alice@example.com", nickname="Alice")
    bob = _register(client, users_path, email="bob@example.com", nickname="Bob")
    alice_headers = _auth(str(alice["token"]))
    bob_headers = _auth(str(bob["token"]))

    added = client.post("/memory", headers=alice_headers, json={"text": "Alice 的目标是本校"})
    assert added.status_code == 200
    assert client.get("/memory", headers=alice_headers).json()["notes"][0]["text"] == (
        "Alice 的目标是本校"
    )
    assert client.get("/memory", headers=bob_headers).json() == {"notes": []}

    client.post("/memory", headers=bob_headers, json={"text": "Bob 的弱点是积分"})
    assert [n["text"] for n in client.get("/memory", headers=alice_headers).json()["notes"]] == [
        "Alice 的目标是本校"
    ]
    assert [n["text"] for n in client.get("/memory", headers=bob_headers).json()["notes"]] == [
        "Bob 的弱点是积分"
    ]

    alice_concept = client.post(
        "/learning/concepts", headers=alice_headers, json={"name": "极限"}
    )
    assert alice_concept.status_code == 201
    due = client.get("/learning", headers=alice_headers).json()["due"]
    assert any(c["name"] == "极限" for c in due)
    assert client.get("/learning", headers=bob_headers).json()["due"] == []

    # 各用户在 users/<user_key>/memory.db 各自一份，不再是单个 data/memory.db
    user_dirs = [path for path in (tmp_path / "users").iterdir() if path.is_dir()]
    assert len(user_dirs) == 2
    assert all((path / "memory.db").is_file() for path in user_dirs)
    assert not (tmp_path / "memory.db").exists()


def test_bank_marks_attempts_and_exams_are_isolated_per_user(tmp_path: Path) -> None:
    bank_path = tmp_path / "bank.db"
    store = BankStore(bank_path, tmp_path / "bank-assets")
    paper = ImportedPaper(
        subject="math2",
        year=2016,
        title="fixture",
        score_total=4.0,
        duration_min=180,
        source="fixture",
        sections=(
            ImportedSection(
                title="一、选择题",
                kind="choice",
                score=4.0,
                questions=(
                    ImportedQuestion(
                        number=1,
                        kind="choice",
                        stem="1+1=?",
                        options=("1", "2"),
                        answer={"choices": [1]},
                        score=4.0,
                        topic="加法",
                    ),
                ),
            ),
        ),
    )
    store.save_paper(paper)
    try:
        set_current_user_key("user-a")
        store.set_mark("math2-2016-1", "star", "A 的收藏")
        assert [m.question_id for m in store.marks()] == ["math2-2016-1"]
        store.save_attempt(
            Attempt(
                id="attempt-a",
                question_id="math2-2016-1",
                mode="practice",
                exam_id=None,
                choice=[1],
                text=None,
                image_path=None,
                elapsed_ms=1000,
                viewed_answer=False,
                correct=True,
                score=None,
                max_score=4.0,
                grade=None,
                created_at="2026-01-01T00:00:00+00:00",
            )
        )
        assert store.attempt("attempt-a") is not None
        exam_a = store.exam_store().create(
            title="A 的模拟考",
            subject="math2",
            kind="simulated",
            blueprint={},
            duration_min=10,
            total_score=4.0,
            items=(),
        )

        set_current_user_key("user-b")
        assert store.marks() == []
        assert store.attempt("attempt-a") is None
        assert store.attempt_question_ids(["attempt-a"]) == {}
        assert store.attempt_details(["attempt-a"]) == []
        assert store.exam_store().get(exam_a.id) is None
        assert store.exam_store().history() == []
        assert store.exam_store().delete(exam_a.id) is False
        store.set_mark("math2-2016-1", "unsure", "B 的不确定")
        assert [(m.kind, m.note) for m in store.marks()] == [("unsure", "B 的不确定")]

        set_current_user_key("user-a")
        assert [(m.kind, m.note) for m in store.marks()] == [("star", "A 的收藏")]
        assert store.exam_store().get(exam_a.id) is not None
    finally:
        clear_current_user_key()


def test_user_store_redis_branch_when_available(tmp_path: Path) -> None:
    store = UserStore(tmp_path / "users.db", redis_client=cast(Redis, FakeRedis()))  # type: ignore[attr-defined]
    fake = cast(FakeRedis, store._redis)  # pyright: ignore[reportPrivateUsage]
    captcha_id, ttl = store.add_captcha("ab12")
    assert ttl == 300
    assert fake.values[f"asktolearn:captcha:{captcha_id}"] == "AB12"
    assert store.check_captcha(captcha_id, "ab12") is True
    assert store.check_captcha(captcha_id, "ab12") is False  # 一次有效


def test_email_normalization() -> None:
    assert normalize_email(" Alice@Example.COM ") == "alice@example.com"
    with pytest.raises(Exception, match="邮箱格式"):
        normalize_email("nope")
