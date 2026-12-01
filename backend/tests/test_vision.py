import base64
from collections.abc import AsyncIterator

from fastapi.testclient import TestClient
from pydantic_ai import BinaryContent
from pydantic_ai.messages import ModelMessage, ModelRequest, UserPromptPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from asktolearn.app import create_app
from asktolearn.config import OFFLINE_MODEL, Settings

PNG = b"\x89PNG\r\n\x1a\nfake-image-bytes"


def _data_uri(media_type: str = "image/png") -> str:
    return f"data:{media_type};base64,{base64.b64encode(PNG).decode()}"


def _body(*file_urls: str, text: str = "这道题怎么做？") -> dict[str, object]:
    parts: list[dict[str, str]] = [{"type": "text", "text": text}]
    parts += [{"type": "file", "mediaType": "image/png", "url": url} for url in file_urls]
    return {
        "id": "chat-1",
        "trigger": "submit-message",
        "messages": [{"id": "m1", "role": "user", "parts": parts}],
    }


def _client(**settings: object) -> TestClient:
    return TestClient(create_app(Settings(llm_model=OFFLINE_MODEL, **settings)))  # type: ignore[arg-type]


def test_image_reaches_the_model_as_binary_content() -> None:
    received: list[list[object]] = []

    async def stream(messages: list[ModelMessage], info: AgentInfo) -> AsyncIterator[str]:
        request = messages[-1]
        assert isinstance(request, ModelRequest)
        for part in request.parts:
            if isinstance(part, UserPromptPart) and not isinstance(part.content, str):
                received.append(list(part.content))
        yield "看到了图片"

    app = create_app(Settings(llm_model=OFFLINE_MODEL))
    client = TestClient(app)
    with app.state.services.tutor_agent.override(model=FunctionModel(stream_function=stream)):
        response = client.post("/chat", json=_body(_data_uri()))

    assert response.status_code == 200
    assert "看到了图片" in response.text
    assert len(received) == 1
    content = received[0]
    assert content[0] == "这道题怎么做？"
    image = content[1]
    assert isinstance(image, BinaryContent)
    assert image.media_type == "image/png"
    assert image.data == PNG


def test_remote_image_urls_are_rejected() -> None:
    response = _client().post("/chat", json=_body("https://example.com/a.png"))
    assert response.status_code == 400


def test_non_image_data_is_rejected() -> None:
    response = _client().post("/chat", json=_body(_data_uri("application/pdf")))
    assert response.status_code == 400


def test_images_are_refused_when_model_has_no_vision() -> None:
    client = _client(llm_vision=False)
    refused = client.post("/chat", json=_body(_data_uri()))
    assert refused.status_code == 400
    assert "不支持图片" in refused.json()["detail"]
    assert client.post("/chat", json=_body()).status_code == 200


def test_malformed_chat_request_is_422() -> None:
    assert _client().post("/chat", json={"nope": 1}).status_code == 422


def test_oversized_chat_request_is_rejected() -> None:
    client = _client(max_chat_request_bytes=100)
    response = client.post("/chat", json=_body(_data_uri()))
    assert response.status_code == 413
