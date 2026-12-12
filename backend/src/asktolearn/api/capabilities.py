"""告诉前端后端启用了哪些功能，前端据此显示或隐藏对应按钮。"""

from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from asktolearn.api.auth import require_access_token
from asktolearn.api.deps import get_services
from asktolearn.runtime import Services

router = APIRouter(dependencies=[Depends(require_access_token)])


class Capabilities(BaseModel):
    vision: bool
    stt: bool
    tts: bool
    # 能不能在输入框里调整这一次提问的思考强度，只有 deepseek 方言支持。
    thinking: bool
    # 掌握度与画像，和记忆共用开关。
    learning: bool
    # 出题、展示图形、询问学生是服务端的工具，恒为 true；看画板要模型能看图。
    quiz: bool
    visual: bool
    board_view: bool
    ask_student: bool
    # 画板旁观（POST /board/glance）也要模型能看图。
    board_glance: bool
    # 历年真题：题库文件存在且已经导入过试卷。
    bank: bool
    # 配置了嵌入服务：真题可以按意思搜（没配时只有关键词）。
    embedding: bool
    # 回答结束后按上下文猜几个追问（POST /suggest）。
    suggest: bool
    # 老师提示（POST /assist）：模型配置坏了应用就起不来，端点恒可用。
    assist: bool


@router.get("/capabilities")
def capabilities(services: Annotated[Services, Depends(get_services)]) -> Capabilities:
    # 题库探测会访问 SQLite，交给 FastAPI 的线程池以免阻塞正在流式输出的会话。
    return Capabilities(
        vision=services.settings.llm_vision,
        stt=services.stt is not None,
        tts=services.tts is not None,
        thinking=services.settings.llm_provider == "deepseek",
        learning=services.learning is not None,
        quiz=True,
        visual=True,
        board_view=services.settings.llm_vision,
        ask_student=True,
        board_glance=services.settings.llm_vision,
        bank=services.bank is not None and services.bank.ready(),
        embedding=services.embedder is not None,
        suggest=True,
        assist=True,
    )
