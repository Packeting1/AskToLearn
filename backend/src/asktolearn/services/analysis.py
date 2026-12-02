"""学习分析：把服务端自己的学习数据交给模型，写一份简短分析存下来。

输入只由服务端拼（画像、记得的事、自评、最近 30 天的数据、薄弱和到期知识点、错题数），
不接受客户端传任何内容。分析是模型输出，**不进后续对话的提示词**：读自己的旧结论会让
判断越滚越偏，学生看到的旧分析也不该变成事实。

和画板旁观一样，这是锦上添花的调用：失败就报错给前端，不影响提问和学习存储。
"""

import contextlib
import logging
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from pydantic_ai import ModelSettings
from pydantic_ai.models import Model

from asktolearn.services.database import Database
from asktolearn.services.learning import INSIGHT_DAYS, LearningStore, local_offset_minutes
from asktolearn.services.llm import run_once
from asktolearn.services.memory import MemoryStore
from asktolearn.services.survey import SurveyStore, build_survey_instructions

logger = logging.getLogger(__name__)

# 只留最近几份：这是给学生看的"这次分析"，不是历史记录。
MAX_ANALYSES = 10
# 这个调用发生在响应头之前；要比反代的读超时（nginx 默认 60 秒）短。
ANALYSIS_TIMEOUT = 45.0
MAX_INPUT_NOTES = 10
MAX_NOTE_CHARS = 80

ANALYSIS_INSTRUCTIONS = """\
你在根据学习数据给学生写一份简短的学情分析。学生正在备考研究生入学考试。
- 用中文 Markdown，不超过 400 字，按四段写：现状 → 薄弱点 → 做题习惯 → 接下来 3 件事。
- 只依据给到的数据，不编造统计、科目或日期；数据里没有的就不提。
- 具体到知识点名字和数字，但不要把数据再抄一遍。
- "接下来 3 件事"是这几天就能动手做的具体事，不要写"制定计划""多加练习"这类空话。
- 不复述题目，不寒暄，不用表格。
"""


class AnalysisFailed(Exception):
    """模型没写出分析（报错、超时、空回复）。消息可以直接展示给学生。"""


@dataclass(frozen=True)
class AnalysisRecord:
    text: str
    created_at: str


_SCHEMA = """
CREATE TABLE IF NOT EXISTS analysis (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
);
"""


class AnalysisStore:
    def __init__(self, path: Path) -> None:
        self._db = Database(path, _SCHEMA)

    def latest(self) -> AnalysisRecord | None:
        with contextlib.closing(self._db.connect()) as connection:
            row = connection.execute(
                "SELECT text, created_at FROM analysis ORDER BY id DESC LIMIT 1"
            ).fetchone()
        return AnalysisRecord(*row) if row else None

    def add(self, text: str) -> AnalysisRecord:
        created_at = datetime.now(UTC).isoformat(timespec="seconds")
        with contextlib.closing(self._db.connect()) as connection, connection:
            connection.execute(
                "INSERT INTO analysis (text, created_at) VALUES (?, ?)", (text, created_at)
            )
            connection.execute(
                "DELETE FROM analysis WHERE id NOT IN"
                " (SELECT id FROM analysis ORDER BY id DESC LIMIT ?)",
                (MAX_ANALYSES,),
            )
        return AnalysisRecord(text, created_at)


def _clip(text: str, limit: int = MAX_NOTE_CHARS) -> str:
    return text if len(text) <= limit else text[:limit] + "…"


def _stats_lines(store: LearningStore, now: datetime) -> list[str]:
    insights = store.insights(local_offset_minutes(now), now)
    stats = store.stats()
    correct_rate = (
        f"{round(100 * insights.correct_30d / insights.attempts_30d)}%"
        if insights.attempts_30d
        else "—"
    )
    took = (
        f"平均每题 {round(insights.avg_elapsed_ms / 1000)} 秒"
        if insights.avg_elapsed_ms is not None
        else "还没记录用时"
    )
    lines = [
        f"最近 {INSIGHT_DAYS} 天：作答 {insights.attempts_30d} 次，答对率 {correct_rate}，"
        f"有做题 {insights.active_days} 天，连续 {insights.streak_days} 天，{took}。",
        f"累计：作答 {stats.attempts} 次，覆盖 {stats.concepts} 个知识点；"
        f"错题未攻克 {insights.mistakes_open} 道，共 {insights.mistakes_total} 道。",
    ]
    if insights.weakest:
        lines.append(
            "正确率最低："
            + "、".join(
                f"{item.concept}（答对 {item.correct}/{item.attempts}）"
                for item in insights.weakest
            )
        )
    if insights.slowest:
        lines.append(
            "平均用时最长："
            + "、".join(
                f"{item.concept}（{round(item.avg_elapsed_ms / 1000)} 秒）"
                for item in insights.slowest
            )
        )
    due = store.due(5, now)
    if due:
        lines.append("到期待复习：" + "、".join(concept.display for concept in due))
    return lines


def build_analysis_input(
    learning: LearningStore,
    memory: MemoryStore,
    survey: SurveyStore,
    now: datetime | None = None,
) -> str | None:
    """拼出这次分析的输入；还没有任何学习数据时返回 None。

    数据够不够只看做题记录和自评：只有画像的话没什么可分析的，前端该先让学生做几道题。
    读库失败会抛异常，调用方按"分析不了"处理。
    """
    moment = now or datetime.now(UTC)
    self_assessment = build_survey_instructions(survey)
    stats = learning.stats()
    if stats.attempts == 0 and self_assessment is None:
        return None
    parts: list[str] = []
    profile = [
        f"- {item.label}：{_clip(item.value or '')}" for item in learning.profile() if item.value
    ]
    if profile:
        parts.append("画像：\n" + "\n".join(profile))
    notes = [note.text for note in memory.list_notes()[-MAX_INPUT_NOTES:]]
    if notes:
        parts.append("记得的事：\n" + "\n".join(f"- {_clip(note)}" for note in notes))
    if self_assessment is not None:
        parts.append(self_assessment)
    parts.append("做题数据：\n" + "\n".join(f"- {line}" for line in _stats_lines(learning, moment)))
    return "\n\n".join(parts)


async def write_analysis(
    model: Model | str | None, prompt: str, model_settings: ModelSettings | None = None
) -> str:
    """让模型写一份分析；模型报错、超时、空回复都抛 `AnalysisFailed`。"""
    try:
        text = (
            await run_once(
                model,
                instructions=ANALYSIS_INSTRUCTIONS,
                prompt=prompt,
                model_settings=model_settings,
                max_wait=ANALYSIS_TIMEOUT,
            )
        ).strip()
    except Exception as error:  # 超时也是它：asyncio.timeout 抛 TimeoutError
        # 原始异常只记日志：它会带上游地址或响应体，不该原样展示给学生。
        logger.warning("写学习分析失败", exc_info=error)
        raise AnalysisFailed("模型没能写出分析，请稍后再试") from error
    if not text:
        raise AnalysisFailed("模型没有给出分析内容")
    return text
