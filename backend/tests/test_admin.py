import base64
import json
import re
import sqlite3
from collections.abc import Callable
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, cast

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic_ai import ModelResponse
from pydantic_ai.messages import ModelMessage, TextPart, ThinkingPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

import asktolearn
from asktolearn.app import create_app
from asktolearn.bank.schema import SCHEMA
from asktolearn.config import OFFLINE_MODEL, Settings
from asktolearn.runtime import SECRET_FIELDS, VALUE_FIELDS, ConfigError
from asktolearn.services.admin_auth import AdminAuth

LOCAL = "http://localhost"
SECRET = "sk-very-secret"
ADMIN_USER = "admin"
ADMIN_PASS = "admin-secret"


def _client(
    settings: Settings | None = None, *, authenticated: bool = True, **kwargs: Any
) -> TestClient:
    app = create_app(
        settings or Settings(llm_model=OFFLINE_MODEL),
        admin_auth=AdminAuth(ADMIN_USER, ADMIN_PASS),
        **kwargs,
    )
    client = TestClient(app, LOCAL)
    if authenticated:
        login = client.post(
            "/admin/api/login", json={"username": ADMIN_USER, "password": ADMIN_PASS}
        )
        assert login.status_code == 200, login.text
        client.headers.update({"Authorization": f"Bearer {login.json()['token']}"})
    return client


def _config_file() -> Path:
    return Path("data/config.json")


def _mock_speech_server(
    client: TestClient, handler: Callable[[httpx.Request], httpx.Response]
) -> None:
    client.app.state.http_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))  # type: ignore[attr-defined]


def _use_model(monkeypatch: pytest.MonkeyPatch, model: FunctionModel) -> None:
    def build_mock_model(_: Settings) -> FunctionModel:
        return model

    monkeypatch.setattr("asktolearn.agents.tutor.build_model", build_mock_model)


def test_page_and_assets_are_served_with_a_strict_csp() -> None:
    client = _client()

    page = client.get("/admin")
    assert page.status_code == 200
    assert "AskToLearn 后端配置" in page.text
    assert "script-src 'self'" in page.headers["content-security-policy"]
    assert "frame-ancestors 'none'" in page.headers["content-security-policy"]
    assert client.get("/admin/assets/admin.js").status_code == 200
    assert client.get("/admin/assets/admin.css").status_code == 200


def test_config_view_never_contains_secrets() -> None:
    settings = Settings(
        llm_model="m",
        llm_base_url="https://gw.example/v1",
        llm_api_key=SECRET,  # type: ignore[arg-type]
        stt_base_url="http://mac/v1",
        stt_model="asr",
    )
    response = _client(settings).get("/admin/api/config")

    assert response.status_code == 200
    assert SECRET not in response.text
    view = response.json()
    assert view["secrets_set"] == {
        "llm_api_key": True,
        "stt_api_key": False,
        "tts_api_key": False,
        "web_search_api_key": False,
        "embedding_api_key": False,
    }
    assert view["values"]["llm_base_url"] == "https://gw.example/v1"
    assert view["values"]["stt_model"] == "asr"
    assert "llm_api_key" not in view["values"]


def test_save_takes_effect_immediately_and_persists_across_restarts() -> None:
    client = _client()
    assert client.get("/capabilities").json() == {
        "vision": True,
        "stt": False,
        "tts": False,
        "thinking": False,
        "learning": False,
        "quiz": True,
        "board_view": True,
        "ask_student": True,
        "board_glance": True,
        "bank": False,
        "embedding": False,
        "suggest": True,
        "assist": True,
    }

    response = client.put(
        "/admin/api/config",
        json={
            "values": {
                "stt_base_url": "http://mac:33301/v1",
                "stt_model": "mlx-community/Qwen3-ASR-1.7B-8bit",
                "tts_base_url": "http://mac:33301/v1",
                "tts_model": "mlx-community/fish-audio-drama-3-4bit",
                "tts_ref_audio": "/Users/me/voice.wav",
                "tts_ref_text": "你好呀",
                "llm_vision": False,
            },
            "secrets": {"tts_api_key": "1"},
        },
    )

    assert response.status_code == 200
    assert response.json()["secrets_set"]["tts_api_key"] is True
    assert client.get("/capabilities").json() == {
        "vision": False,
        "stt": True,
        "tts": True,
        "thinking": False,
        "learning": False,
        "quiz": True,
        "board_view": False,
        "ask_student": True,
        "board_glance": False,
        "bank": False,
        "embedding": False,
        "suggest": True,
        "assist": True,
    }

    saved = json.loads(_config_file().read_text(encoding="utf-8"))
    assert saved["tts_model"] == "mlx-community/fish-audio-drama-3-4bit"
    assert saved["tts_api_key"] == "1"
    assert saved["tts_ref_text"] == "你好呀"

    restarted = _client()
    assert restarted.get("/capabilities").json() == {
        "vision": False,
        "stt": True,
        "tts": True,
        "thinking": False,
        "learning": False,
        "quiz": True,
        "board_view": False,
        "ask_student": True,
        "board_glance": False,
        "bank": False,
        "embedding": False,
        "suggest": True,
        "assist": True,
    }
    assert (
        restarted.get("/admin/api/config").json()["values"]["tts_ref_audio"]
        == "/Users/me/voice.wav"
    )


def test_saved_settings_override_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    _config_file().parent.mkdir()
    _config_file().write_text(json.dumps({"llm_model": "from-file"}), encoding="utf-8")
    monkeypatch.setenv("ASKTOLEARN_LLM_MODEL", "from-env")
    monkeypatch.setenv("ASKTOLEARN_STT_LANGUAGE", "Chinese")

    values = _client(Settings()).get("/admin/api/config").json()["values"]

    assert values["llm_model"] == "from-file"
    assert values["stt_language"] == "Chinese"


def test_secrets_are_kept_replaced_or_cleared() -> None:
    client = _client()
    client.put("/admin/api/config", json={"secrets": {"llm_api_key": "one"}})

    def saved_key() -> str | None:
        return json.loads(_config_file().read_text(encoding="utf-8"))["llm_api_key"]

    client.put("/admin/api/config", json={"values": {"llm_model": "other"}})
    assert saved_key() == "one"

    client.put("/admin/api/config", json={"secrets": {"llm_api_key": "  two  "}})
    assert saved_key() == "two"

    response = client.put("/admin/api/config", json={"secrets": {"llm_api_key": ""}})
    assert saved_key() is None
    assert response.json()["secrets_set"]["llm_api_key"] is False


def test_blank_values_restore_defaults() -> None:
    client = _client()
    client.put(
        "/admin/api/config", json={"values": {"tts_base_url": "http://x/v1", "tts_model": "m"}}
    )
    client.put(
        "/admin/api/config",
        json={"values": {"tts_base_url": " ", "tts_model": "", "tts_speed": ""}},
    )

    values = client.get("/admin/api/config").json()["values"]
    assert values["tts_base_url"] is None
    assert values["tts_speed"] is None
    assert client.get("/capabilities").json()["tts"] is False


def test_compaction_and_the_query_instruction_are_editable() -> None:
    client = _client()
    saved = client.put(
        "/admin/api/config",
        json={
            "values": {
                "embedding_query_instruction": "为这个句子生成表示以用于检索相关文章：",
                "compaction_enabled": True,
                "llm_context_tokens": "64000",
                "compaction_ratio": "0.5",
                "compaction_timeout": "15",
            }
        },
    )
    assert saved.status_code == 200, saved.text

    values = client.get("/admin/api/config").json()["values"]
    assert values["embedding_query_instruction"] == "为这个句子生成表示以用于检索相关文章："
    assert values["compaction_enabled"] is True
    assert values["llm_context_tokens"] == 64_000
    assert values["compaction_ratio"] == 0.5
    assert values["compaction_timeout"] == 15.0

    services = cast("Any", client.app.state.services)  # type: ignore[attr-defined]
    assert services.settings.compaction_enabled is True
    assert services.settings.llm_context_tokens == 64_000
    assert services.settings.embedding_query_instruction.startswith("为这个句子")

    # 越界的数值和空的窗口不会把旧配置改坏。
    rejected = client.put(
        "/admin/api/config",
        json={"values": {"compaction_ratio": "1.5", "llm_context_tokens": "0"}},
    )
    assert rejected.status_code == 422
    assert client.get("/admin/api/config").json()["values"]["compaction_ratio"] == 0.5


def test_memory_and_learning_settings_flip_the_capability() -> None:
    client = _client()
    assert client.get("/capabilities").json()["learning"] is False

    saved = client.put(
        "/admin/api/config",
        json={"values": {"memory_enabled": True, "memory_max_notes": "120"}},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["values"]["memory_enabled"] is True
    assert saved.json()["values"]["memory_max_notes"] == 120
    # 保存即重建 Services，前端下次取 /capabilities 就能看到学习入口。
    assert client.get("/capabilities").json()["learning"] is True
    services = cast("Any", client.app.state.services)  # type: ignore[attr-defined]
    assert services.settings.memory_max_notes == 120

    off = client.put("/admin/api/config", json={"values": {"memory_enabled": False}})
    assert off.status_code == 200, off.text
    # 关掉开关不改条数上限。
    assert off.json()["values"]["memory_max_notes"] == 120
    assert client.get("/capabilities").json()["learning"] is False
    # 重启后仍然是关闭状态（写进了配置文件）。
    assert json.loads(_config_file().read_text(encoding="utf-8"))["memory_enabled"] is False


@pytest.mark.parametrize("count", ["0", "1001", "abc", "-1"])
def test_invalid_memory_note_limits_are_rejected(count: str) -> None:
    client = _client()

    response = client.put("/admin/api/config", json={"values": {"memory_max_notes": count}})

    assert response.status_code == 422
    assert client.get("/admin/api/config").json()["values"]["memory_max_notes"] == 50


def test_the_memory_path_is_read_only() -> None:
    client = _client()

    # 路径只能用环境变量设置：直接提交它会被拒绝，也不出现在可编辑项里。
    response = client.put("/admin/api/config", json={"values": {"memory_path": "data/other.db"}})
    assert response.status_code == 422
    assert "memory_path" in response.json()["detail"]
    assert "memory_path" not in client.get("/admin/api/config").json()["values"]


def test_enabling_memory_without_a_path_is_rejected(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ASKTOLEARN_MEMORY_PATH", "")
    client = _client()

    response = client.put("/admin/api/config", json={"values": {"memory_enabled": True}})

    assert response.status_code == 422
    assert "memory_path" in response.json()["detail"]
    assert client.get("/capabilities").json()["learning"] is False


def test_the_config_view_lists_read_only_paths_and_file_times() -> None:
    client = _client()

    view = client.get("/admin/api/config").json()
    assert set(view["paths"]) == {"memory", "compaction", "bank", "bank_assets", "bank_report"}
    memory = view["paths"]["memory"]
    assert memory["path"] == str(Path("data/memory.db").resolve())
    assert memory["exists"] is False
    assert memory["modified_at"] is None
    # 没导入题库时题库不就绪，配置页据此禁用「刷新导入报告」。
    assert view["bank_ready"] is False
    # 只读信息里不能有密钥。
    assert SECRET not in json.dumps(view)

    report = Path("data/bank-report.json")
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text('{"totals": {"questions": 5}}', encoding="utf-8")
    info = client.get("/admin/api/config").json()["paths"]["bank_report"]
    assert info["path"] == str(report.resolve())
    assert info["exists"] is True
    assert info["modified_at"] is not None


def test_the_config_view_reports_a_ready_bank() -> None:
    # 只为了让 bank.ready() 为真：库里有行，接口才认为导入过。
    Path("data").mkdir(parents=True, exist_ok=True)
    with sqlite3.connect("data/bank.db") as connection:
        connection.executescript(SCHEMA)
        connection.execute(
            "INSERT INTO papers (id, subject, year, title, imported_at)"
            " VALUES ('math2-2016', 'math2', 2016, 'fixture', '2026-01-01T00:00:00+00:00')"
        )

    view = _client().get("/admin/api/config").json()

    assert view["bank_ready"] is True
    assert view["paths"]["bank"]["exists"] is True


@pytest.mark.parametrize(
    ("body", "message"),
    [
        ({"values": {"tts_base_url": "http://x/v1"}}, "TTS 的 base_url"),
        ({"values": {"llm_thinking": "high"}}, "provider=deepseek"),
        ({"values": {"tts_ref_text": "x"}}, "ref_audio"),
        ({"values": {"tts_speed": "fast"}}, "tts_speed"),
        ({"values": {"llm_provider": "unknown"}}, "llm_provider"),
        ({"values": {"access_token": "x"}}, "不能修改"),
        ({"values": {"host": "0.0.0.0"}}, "不能修改"),
        ({"secrets": {"access_token": "x"}}, "不是密钥"),
        ({"unknown": 1}, "unknown"),
    ],
)
def test_invalid_settings_are_rejected_and_nothing_changes(
    body: dict[str, Any], message: str
) -> None:
    client = _client()

    response = client.put("/admin/api/config", json=body)

    assert response.status_code == 422
    assert message in json.dumps(response.json(), ensure_ascii=False)
    assert not _config_file().exists()
    assert client.get("/admin/api/config").json()["values"]["llm_model"] == OFFLINE_MODEL


def test_a_deepseek_dialect_without_a_key_is_rejected_with_a_readable_message(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    client = _client()

    response = client.put(
        "/admin/api/config", json={"values": {"llm_provider": "deepseek", "llm_model": "m"}}
    )

    assert response.status_code == 422
    assert "模型配置无效" in response.json()["detail"]
    assert not _config_file().exists()


def test_save_fails_cleanly_without_a_config_file() -> None:
    client = _client(Settings(llm_model=OFFLINE_MODEL, config_file=None))

    response = client.put("/admin/api/config", json={"values": {"llm_vision": False}})

    assert response.status_code == 500
    assert "无法保存" in response.json()["detail"]
    assert client.get("/capabilities").json()["vision"] is True


def test_an_empty_config_file_setting_disables_saving(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ASKTOLEARN_CONFIG_FILE", "")

    client = _client(Settings())

    assert client.get("/admin/api/config").json()["config_file"] is None
    response = client.put("/admin/api/config", json={"values": {"llm_vision": False}})
    assert response.status_code == 500


def test_a_broken_config_file_stops_startup_with_the_path() -> None:
    _config_file().parent.mkdir()
    _config_file().write_text("{not json", encoding="utf-8")

    with pytest.raises(ConfigError, match=r"config\.json"):
        create_app(Settings(llm_model=OFFLINE_MODEL))


def test_admin_api_requires_admin_login() -> None:
    client = _client(authenticated=False)

    assert client.get("/admin").status_code == 200
    assert client.get("/admin/api/config").status_code == 401
    assert client.put("/admin/api/config", json={}).status_code == 401
    assert client.post("/admin/api/test/llm", json={}).status_code == 401
    assert (
        client.get("/admin/api/config", headers={"Authorization": "Bearer nope"}).status_code
        == 401
    )
    assert (
        client.post(
            "/admin/api/login", json={"username": ADMIN_USER, "password": "wrong"}
        ).status_code
        == 401
    )
    login = client.post(
        "/admin/api/login", json={"username": ADMIN_USER, "password": ADMIN_PASS}
    )
    assert login.status_code == 200
    auth = {"Authorization": f"Bearer {login.json()['token']}"}
    assert client.get("/admin/api/config", headers=auth).status_code == 200
    assert client.post("/admin/api/logout", headers=auth).status_code == 204
    assert client.get("/admin/api/config", headers=auth).status_code == 401


def test_admin_login_needs_env_credentials() -> None:
    client = TestClient(create_app(Settings(llm_model=OFFLINE_MODEL)), LOCAL)

    response = client.post(
        "/admin/api/login", json={"username": ADMIN_USER, "password": ADMIN_PASS}
    )
    assert response.status_code == 503
    assert "ASKTOLEARN_ADMIN_USERNAME" in response.json()["detail"]
    assert client.get("/admin/api/config").status_code == 401


def test_admin_api_rejects_other_websites_but_accepts_configured_host() -> None:
    client = _client()

    cross_site = client.put(
        "/admin/api/config", json={}, headers={"Origin": "https://evil.example"}
    )
    assert cross_site.status_code == 403
    same_site = client.get("/admin/api/config", headers={"Origin": LOCAL})
    assert same_site.status_code == 200

    for host in ("localhost:8000", "127.0.0.1:8000", "[::1]:8000", "yoswitassistant.mob-mob.com"):
        assert client.get("/admin/api/config", headers={"Host": host}).status_code == 200


def test_exposed_server_requires_admin_login_not_access_token() -> None:
    settings = Settings(
        llm_model=OFFLINE_MODEL,
        host="0.0.0.0",
        admin_username=ADMIN_USER,
        admin_password=ADMIN_PASS,  # type: ignore[arg-type]
    )
    client = TestClient(create_app(settings), "http://192.168.1.5:8000")

    assert client.get("/admin/api/config").status_code == 401
    login = client.post(
        "/admin/api/login", json={"username": ADMIN_USER, "password": ADMIN_PASS}
    )
    assert login.status_code == 200
    ok = client.get(
        "/admin/api/config",
        headers={"Authorization": f"Bearer {login.json()['token']}"},
    )
    assert ok.status_code == 200


def test_saving_requires_a_json_body() -> None:
    response = _client().put(
        "/admin/api/config",
        content='{"values": {"llm_vision": false}}',
        headers={"content-type": "text/plain"},
    )

    assert response.status_code == 422


def test_llm_probe_reports_thinking_and_does_not_change_the_live_config(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def reply(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        return ModelResponse(parts=[ThinkingPart("想一想"), TextPart("好")])

    _use_model(monkeypatch, FunctionModel(reply))
    client = _client()

    result = client.post("/admin/api/test/llm", json={"values": {"llm_model": "real-model"}}).json()

    assert result["ok"] is True
    assert result["thinking"] is True
    assert "好" in result["message"]
    assert client.get("/admin/api/config").json()["values"]["llm_model"] == OFFLINE_MODEL


def test_llm_probe_reports_failures_and_the_offline_model() -> None:
    offline = _client().post("/admin/api/test/llm", json={}).json()
    assert offline["ok"] is True
    assert "离线" in offline["message"]


def test_llm_probe_shows_why_the_model_failed(monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        raise RuntimeError("401 invalid key")

    _use_model(monkeypatch, FunctionModel(boom))

    result = _client().post("/admin/api/test/llm", json={"values": {"llm_model": "real"}}).json()

    assert result["ok"] is False
    assert "401 invalid key" in result["detail"]


def test_tts_probe_sends_the_draft_settings_and_returns_playable_audio() -> None:
    bodies: list[dict[str, Any]] = []
    auth: list[str | None] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        auth.append(request.headers.get("authorization"))
        return httpx.Response(200, content=b"RIFFwav", headers={"content-type": "audio/wav"})

    client = _client()
    _mock_speech_server(client, handler)

    result = client.post(
        "/admin/api/test/tts",
        json={
            "values": {
                "tts_base_url": "http://mac:33301/v1",
                "tts_model": "fish",
                "tts_ref_audio": "/Users/me/voice.wav",
                "tts_ref_text": "你好呀",
            },
            "secrets": {"tts_api_key": "1"},
            "text": "测试一句",
        },
    ).json()

    assert result["ok"] is True
    assert base64.b64decode(result["audio_base64"]) == b"RIFFwav"
    assert result["media_type"] == "audio/wav"
    once = {
        "model": "fish",
        "response_format": "wav",
        "ref_audio": "/Users/me/voice.wav",
        "ref_text": "你好呀",
        "input": "测试一句",
    }
    # 一次完整合成给页面试听，一次流式合成确认朗读用的接口也能用。
    assert bodies == [once, {**once, "stream": True}]
    assert auth == ["Bearer 1", "Bearer 1"]
    assert client.get("/capabilities").json()["tts"] is False


def test_tts_probe_fails_when_the_streamed_audio_is_not_wav() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        stream = json.loads(request.content).get("stream", False)
        return httpx.Response(200, content=b"ID3mp3" if stream else b"RIFFwav")

    client = _client()
    _mock_speech_server(client, handler)

    result = client.post(
        "/admin/api/test/tts",
        json={"values": {"tts_base_url": "http://mac/v1", "tts_model": "fish"}},
    ).json()

    assert result["ok"] is False
    assert "流式" in result["message"]


def test_tts_probe_shows_the_servers_reason() -> None:
    client = _client()
    _mock_speech_server(
        client,
        lambda _: httpx.Response(400, json={"detail": "Reference audio file not found: /x.wav"}),
    )

    result = client.post(
        "/admin/api/test/tts",
        json={"values": {"tts_base_url": "http://mac/v1", "tts_model": "fish"}},
    ).json()

    assert result["ok"] is False
    assert "HTTP 400" in result["message"]
    assert result["detail"] == "Reference audio file not found: /x.wav"


def test_stt_probe_sends_silence_and_reports_the_transcript() -> None:
    seen: list[bytes] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.content)
        return httpx.Response(200, json={"text": ""})

    client = _client()
    _mock_speech_server(client, handler)

    result = client.post(
        "/admin/api/test/stt",
        json={"values": {"stt_base_url": "http://mac/v1", "stt_model": "asr"}},
    ).json()

    assert result["ok"] is True
    assert result["transcript"] == ""
    assert b"RIFF" in seen[0]


def test_a_probe_ignores_half_filled_settings_of_other_services() -> None:
    client = _client()

    result = client.post(
        "/admin/api/test/llm",
        json={"values": {"stt_base_url": "http://mac/v1", "tts_model": "m"}},
    )

    assert result.status_code == 200
    assert result.json()["ok"] is True


def test_probes_explain_that_the_speech_service_is_not_configured() -> None:
    client = _client()
    for target in ("stt", "tts"):
        result = client.post(f"/admin/api/test/{target}", json={}).json()
        assert result["ok"] is False
        assert "没有配置" in result["message"]


def test_probe_with_unreachable_server_is_a_readable_failure() -> None:
    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    client = _client()
    _mock_speech_server(client, refuse)

    result = client.post(
        "/admin/api/test/tts",
        json={"values": {"tts_base_url": "http://mac/v1", "tts_model": "fish"}},
    ).json()

    assert result == {
        "ok": False,
        "message": "无法连接语音合成服务",
        "detail": None,
        "latency_ms": None,
        "thinking": None,
        "transcript": None,
        "dimensions": None,
        "audio_base64": None,
        "media_type": None,
    }


def test_the_admin_page_has_an_input_for_every_editable_field() -> None:
    static = Path(asktolearn.__file__).parent / "static" / "admin.html"
    html = static.read_text(encoding="utf-8")
    fields = set(re.findall(r'data-field="([^"]+)"', html))
    secrets = set(re.findall(r'data-secret="([^"]+)"', html))

    # 配置页和 runtime 的字段清单是手写的两份，漏一条就是「保存成功但改不了」。
    assert fields == set(VALUE_FIELDS)
    assert secrets == set(SECRET_FIELDS)
    for name in SECRET_FIELDS:
        assert f'data-clear="{name}"' in html


class _AdminPage(HTMLParser):
    """配置页的结构盘点：分组、导航、字段各自落在哪个分组里。

    约定（和 admin.html / admin.js 顶部注释一致）：
    - 分组是 <section data-section="键">，导航项是 <a data-nav="键" href="#键">；
    - 可编辑字段用 data-field / data-secret，并且必须落在某个分组里。
    """

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.ids: list[str] = []
        self.sections: list[str] = []
        self.section_hidden: dict[str, bool] = {}
        self.nav: list[str] = []
        self.nav_labels: dict[str, str] = {}
        self.nav_mode: str | None = None
        self.has_nav_element = False
        self.fields: list[tuple[str, str | None]] = []
        self._section_stack: list[str | None] = []
        self._nav_text: list[str] | None = None
        self._nav_key: str | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = dict(attrs)
        if "id" in values:
            self.ids.append(str(values["id"]))
        if tag == "nav":
            self.has_nav_element = True
            if values.get("data-nav-narrow"):
                self.nav_mode = values["data-nav-narrow"]
        if tag == "section":
            key = values.get("data-section")
            self._section_stack.append(key)
            if key:
                self.sections.append(key)
                self.section_hidden[key] = "hidden" in values
        if tag == "a":
            key = values.get("data-nav")
            if key:
                self.nav.append(key)
                self._nav_key = key
                self._nav_text = []
        for attribute in ("data-field", "data-secret"):
            if attribute in values:
                group = next((key for key in reversed(self._section_stack) if key), None)
                self.fields.append((str(values[attribute]), group))

    def handle_data(self, data: str) -> None:
        if self._nav_text is not None:
            self._nav_text.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "section" and self._section_stack:
            self._section_stack.pop()
        if tag == "a" and self._nav_key is not None:
            self.nav_labels[self._nav_key] = "".join(self._nav_text or []).strip()
            self._nav_key = None
            self._nav_text = None


def _admin_page() -> _AdminPage:
    static = Path(asktolearn.__file__).parent / "static" / "admin.html"
    page = _AdminPage()
    page.feed(static.read_text(encoding="utf-8"))
    return page


def test_the_admin_page_is_split_into_navigation_groups() -> None:
    page = _admin_page()

    assert page.has_nav_element
    # 七个分组：概览、模型与回答、语音、题库、语义检索、记忆与学习、服务与环境。
    assert page.nav == [
        "overview",
        "model",
        "speech",
        "bank",
        "embedding",
        "learning",
        "service",
    ]
    # 导航和分组一一对应，顺序也一致；漏一个分组就是永远看不到的卡片。
    assert page.nav == page.sections
    for key in page.sections:
        assert page.nav_labels[key], f"导航项 {key} 没有文字"
    assert page.nav_labels["learning"] == "记忆与学习"
    assert len(set(page.ids)) == len(page.ids), "页面里有重复 id"


def test_the_learning_group_has_the_switch_and_a_read_only_path() -> None:
    page = _admin_page()
    fields = dict(page.fields)
    html = (Path(asktolearn.__file__).parent / "static" / "admin.html").read_text(encoding="utf-8")

    assert fields["memory_enabled"] == "learning"
    assert fields["memory_max_notes"] == "learning"
    # 记忆库路径故意不是可编辑字段：只能通过环境变量设置。
    assert "memory_path" not in fields
    assert 'id="memory-path"' in html
    assert 'id="memory-path-state"' in html
    assert "ASKTOLEARN_MEMORY_PATH" in html
    # 条数上限 1–1000，和 config.py 的 Field 一致。
    assert re.search(r'<input[^>]*min="1"[^>]*max="1000"[^>]*data-field="memory_max_notes"', html)


def test_the_bank_and_embedding_groups_show_read_only_state() -> None:
    html = (Path(asktolearn.__file__).parent / "static" / "admin.html").read_text(encoding="utf-8")

    # 题库：报告文件时间、「刷新导入报告」，不提供上传（几百 MB 走命令行更稳）。
    assert 'id="bank-refresh"' in html
    assert "刷新导入报告" in html
    assert 'id="bank-report-info"' in html
    assert 'type="file"' not in html
    # 语义检索：覆盖率、模型、维度、最后建索引时间和强制重建按钮。
    assert 'id="embedding-progress"' in html
    assert "data-embedding-model" in html
    assert "data-embedding-dimensions" in html
    assert "data-embedding-coverage" in html
    assert "data-embedding-last" in html
    assert 'data-force="1"' in html
    assert "强制重建索引" in html
    # 新控件同样只用同源脚本和样式：没有内联 script / style，CSP 不用放宽。
    assert re.search(r"<script(?![^>]*\bsrc=)", html) is None
    assert re.search(r"<style\b", html) is None
    assert ' style="' not in html


def test_every_group_has_a_landing_section_with_a_matching_id() -> None:
    page = _admin_page()
    html = (Path(asktolearn.__file__).parent / "static" / "admin.html").read_text(encoding="utf-8")

    for key in page.nav:
        assert f'id="section-{key}"' in html
        assert f'href="#{key}"' in html
        assert f'data-section="{key}"' in html
    # 起始只展开一个分组，其余靠导航切换（字段仍在 DOM 里）。
    assert sum(1 for hidden in page.section_hidden.values() if not hidden) == 1
    assert next(key for key, hidden in page.section_hidden.items() if not hidden) == page.nav[0]


def test_every_editable_field_lives_in_a_declared_group() -> None:
    page = _admin_page()

    assert page.fields
    orphans = [name for name, group in page.fields if group is None]
    assert orphans == [], "这些字段不在任何 data-section 里"
    for _, group in page.fields:
        assert group in page.sections


def test_the_page_keeps_a_save_button_and_a_global_status_area() -> None:
    html = (Path(asktolearn.__file__).parent / "static" / "admin.html").read_text(encoding="utf-8")
    page = _admin_page()

    assert 'type="submit" id="save"' in html
    assert 'id="save-status" role="status"' in html
    # 保存条在分组之外，切换分组后仍然看得见。
    assert 'class="savebar"' in html
    assert "save" in page.ids
    assert "save-status" in page.ids


def test_the_navigation_has_a_narrow_screen_scroll_mode() -> None:
    html = (Path(asktolearn.__file__).parent / "static" / "admin.html").read_text(encoding="utf-8")
    page = _admin_page()

    # 窄屏 / iPad 竖屏用顶部横向滚动的 tab，桌面用左侧导航（判断在 admin.css 里）。
    assert page.nav_mode == "scroll"
    assert 'aria-label="配置分类"' in html
    assert "nav-link" in html
    assert "aria-current=" not in html  # 初始不带，由 admin.js 按 hash 设置
