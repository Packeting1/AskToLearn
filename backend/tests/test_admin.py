import base64
import json
import re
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
from asktolearn.config import OFFLINE_MODEL, Settings
from asktolearn.runtime import SECRET_FIELDS, VALUE_FIELDS, ConfigError

LOCAL = "http://localhost"
SECRET = "sk-very-secret"


def _client(settings: Settings | None = None, **kwargs: Any) -> TestClient:
    return TestClient(create_app(settings or Settings(llm_model=OFFLINE_MODEL), **kwargs), LOCAL)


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
        "visual": True,
        "board_view": True,
        "ask_student": True,
        "board_glance": True,
        "bank": False,
        "embedding": False,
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
        "visual": True,
        "board_view": False,
        "ask_student": True,
        "board_glance": False,
        "bank": False,
        "embedding": False,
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
        "visual": True,
        "board_view": False,
        "ask_student": True,
        "board_glance": False,
        "bank": False,
        "embedding": False,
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


def test_admin_api_requires_the_access_token() -> None:
    client = _client(Settings(llm_model=OFFLINE_MODEL, access_token=SECRET))  # type: ignore[arg-type]
    auth = {"Authorization": f"Bearer {SECRET}"}

    assert client.get("/admin").status_code == 200
    assert client.get("/admin/api/config").status_code == 401
    assert client.put("/admin/api/config", json={}).status_code == 401
    assert client.post("/admin/api/test/llm", json={}).status_code == 401
    assert (
        client.get("/admin/api/config", headers={"Authorization": "Bearer nope"}).status_code == 401
    )
    assert client.get("/admin/api/config", headers=auth).status_code == 200


def test_admin_api_rejects_other_websites_and_rebinding_hosts() -> None:
    client = _client()

    cross_site = client.put(
        "/admin/api/config", json={}, headers={"Origin": "https://evil.example"}
    )
    assert cross_site.status_code == 403
    same_site = client.get("/admin/api/config", headers={"Origin": LOCAL})
    assert same_site.status_code == 200

    rebinding = client.get("/admin/api/config", headers={"Host": "evil.example:8000"})
    assert rebinding.status_code == 403
    for host in ("localhost:8000", "127.0.0.1:8000", "[::1]:8000"):
        assert client.get("/admin/api/config", headers={"Host": host}).status_code == 200


def test_the_host_check_does_not_replace_the_token_on_exposed_servers() -> None:
    settings = Settings(llm_model=OFFLINE_MODEL, host="0.0.0.0", access_token=SECRET)  # type: ignore[arg-type]
    client = TestClient(create_app(settings), "http://192.168.1.5:8000")

    assert client.get("/admin/api/config").status_code == 401
    ok = client.get("/admin/api/config", headers={"Authorization": f"Bearer {SECRET}"})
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
    assert len(page.sections) >= 5
    # 导航和分组一一对应，顺序也一致；漏一个分组就是永远看不到的卡片。
    assert page.nav == page.sections
    for key in page.sections:
        assert page.nav_labels[key], f"导航项 {key} 没有文字"
    assert len(set(page.ids)) == len(page.ids), "页面里有重复 id"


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
