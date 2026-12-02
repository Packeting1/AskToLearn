"""会话学科分类：把一条提问归到四科之一，并给一个简短考点。

历史会话存在前端本机，后端没有会话存储，所以分类只看这次提问的文字（可再带一小截标题）。
这个调用在用户发出第一条问题后后台发出，必须快、失败不影响提问：模型报错、超时、输出不
合格都退回关键词启发式。启发式是纯函数、毫秒级，离线模型（`test`）和没配密钥时也能给结果。

不写库、不记记忆、不缓存跨请求结果：同一个问题分两次是很便宜的，要不要复用由前端决定。
"""

import logging
import math
from typing import Literal

from pydantic import BaseModel
from pydantic_ai import ModelSettings
from pydantic_ai.models import Model

from asktolearn.services.llm import run_once

logger = logging.getLogger(__name__)

Subject = Literal["politics", "math2", "english2", "cs408", "other"]

# topic 只放考点名，不是一句描述；超长的截断而不是整份退回。
MAX_TOPIC_CHARS = 20
# 分类在用户提问后后台跑，等太久前端早就自己分了；8 秒也够思考最低档出结果。
CLASSIFY_TIMEOUT = 8.0

# 关键词 -> 考点的规范写法。只收各科真正专有的词，不要「题」「怎么」这类到处都是的字。
KEYWORDS: dict[str, dict[str, str]] = {
    "math2": {
        "极限": "极限",
        "导数": "导数",
        "求导": "导数",
        "微分": "微分",
        "积分": "积分",
        "定积分": "定积分",
        "二重积分": "二重积分",
        "矩阵": "矩阵",
        "行列式": "行列式",
        "特征值": "特征值",
        "特征向量": "特征值",
        "线性方程组": "线性方程组",
        "向量": "向量",
        "概率": "概率",
        "随机变量": "概率",
        "函数": "函数",
        "微分方程": "微分方程",
        "级数": "级数",
        "洛必达": "极限",
        "中值定理": "中值定理",
        "偏导": "偏导数",
        "连续性": "连续",
    },
    "politics": {
        "马原": "马克思主义基本原理",
        "马克思主义": "马克思主义基本原理",
        "毛中特": "毛泽东思想和中国特色社会主义理论体系",
        "毛泽东思想": "毛泽东思想",
        "史纲": "中国近现代史纲要",
        "近代史": "中国近现代史纲要",
        "思修": "思想道德与法治",
        "唯物": "唯物论",
        "唯心": "唯心主义",
        "辩证法": "唯物辩证法",
        "认识论": "认识论",
        "剩余价值": "剩余价值",
        "资本": "资本",
        "商品": "商品",
        "价值规律": "价值规律",
        "社会主义": "社会主义",
        "政治经济学": "政治经济学",
        "矛盾的普遍性": "矛盾",
        "发展观": "发展观",
        "新民主主义": "新民主主义革命",
        "改革开放": "改革开放",
    },
    "english2": {
        "翻译": "翻译",
        "英译汉": "翻译",
        "作文": "写作",
        "写作": "写作",
        "小作文": "写作",
        "大作文": "写作",
        "阅读": "阅读理解",
        "完形": "完形填空",
        "语法": "语法",
        "长难句": "长难句",
        "从句": "从句",
        "时态": "时态",
        "词汇": "词汇",
        "英语": "英语",
        "英二": "英语二",
        "段落": "段落",
        "句子": "句子",
    },
    "cs408": {
        "数据结构": "数据结构",
        "操作系统": "操作系统",
        "计算机网络": "计算机网络",
        "网络": "计算机网络",
        "计算机组成": "计算机组成原理",
        "组成原理": "计算机组成原理",
        "算法": "算法",
        "进程": "进程管理",
        "线程": "进程管理",
        "内存": "内存管理",
        "虚拟内存": "虚拟内存",
        "页面置换": "页面置换",
        "死锁": "死锁",
        "调度": "调度",
        "二叉树": "二叉树",
        "队列": "队列",
        "栈": "栈",
        "排序": "排序",
        "查找": "查找",
        "哈希": "散列",
        "缓存": "缓存",
        "tcp": "TCP",
        "ip": "IP",
        "路由": "路由",
        "指令": "指令系统",
        "总线": "总线",
        "流水线": "流水线",
        "中断": "中断",
        "文件系统": "文件系统",
        "汇编": "汇编",
    },
}

# 命中数相同时按这个顺序取舍，结果稳定、可复现。
SUBJECT_ORDER: tuple[Subject, ...] = ("math2", "politics", "english2", "cs408")

HEURISTIC_MIN_CONFIDENCE = 0.3
HEURISTIC_MAX_CONFIDENCE = 0.5

CLASSIFY_INSTRUCTIONS = f"""\
你在给考研学生的提问分类。只输出结构化结果，不要解释。
- subject：politics（政治）、math2（数学二）、english2（英语二）、cs408（408 计算机学科专业
  基础）之一；不属于这四科（学习方法、闲聊、其他专业课）选 other。
- topic：这一问涉及的具体考点名，2–{MAX_TOPIC_CHARS} 个中文字，例如「极限」「剩余价值」
  「进程调度」「长难句」。写考点名，不要写整句，不要带标点或书名号；拿不准或 other 时写「其他」。
- confidence：0 到 1 的把握，拿不准给 0.3–0.5，很明确才给 0.8 以上。
科目边界：数学二只有高等数学和线性代数，不考概率论；英语二指考研英语二的题型（完形、
阅读、新题型、翻译、大小作文）；408 指数据结构、计算机组成原理、操作系统、计算机网络。
一段话里出现多个科目时，按学生真正在问的那一科算。
"""


class Classification(BaseModel):
    subject: Subject
    topic: str = ""
    confidence: float = 0.5
    source: Literal["ai", "heuristic"] = "heuristic"


def _clean_topic(topic: str) -> str:
    """合并空白并截断：模型偶尔会写整句、带换行或前后空格。"""
    return " ".join(topic.split())[:MAX_TOPIC_CHARS]


def _confidence(hits: int) -> float:
    # 启发式只看关键词，把握一律给低值：前端据此决定要不要等模型、要不要人工改。
    return round(min(HEURISTIC_MAX_CONFIDENCE, HEURISTIC_MIN_CONFIDENCE + 0.05 * hits), 2)


def heuristic(text: str) -> Classification:
    """按关键词把文字归到一科；一个关键词都没命中就是 other，source 永远是 heuristic。"""
    haystack = text.lower()
    best_subject: Subject = "other"
    best_topic = "其他"
    best_hits = 0
    best_length = 0
    for subject in SUBJECT_ORDER:
        hits = 0
        topic = ""
        longest = 0
        for keyword, name in KEYWORDS[subject].items():
            if keyword in haystack:
                hits += 1
                if len(keyword) > longest:
                    longest, topic = len(keyword), name
        # 命中多的优先；一样多时更长的关键词更具体。
        if hits and (hits > best_hits or (hits == best_hits and longest > best_length)):
            best_subject, best_topic = subject, topic
            best_hits, best_length = hits, longest
    if not best_hits:
        return Classification(
            subject="other", topic="其他", confidence=HEURISTIC_MIN_CONFIDENCE, source="heuristic"
        )
    return Classification(
        subject=best_subject,
        topic=best_topic[:MAX_TOPIC_CHARS],
        confidence=_confidence(best_hits),
        source="heuristic",
    )


def _prompt(text: str, title: str | None) -> str:
    lines = [f"会话标题：{title}"] if title else []
    lines.extend(("学生这次的提问：", text))
    return "\n".join(lines)


def _checked(result: Classification, text: str) -> Classification:
    """清理模型输出；空考点或置信度不是有限数时退回启发式，越界的置信度夹紧。"""
    topic = _clean_topic(result.topic)
    if not topic:
        return heuristic(text)
    confidence = result.confidence
    if not math.isfinite(confidence):
        return heuristic(text)
    return Classification(
        subject=result.subject,
        topic=topic,
        confidence=round(min(1.0, max(0.0, confidence)), 2),
        source="ai",
    )


async def classify(
    model: Model | str | None,
    text: str,
    *,
    title: str | None = None,
    model_settings: ModelSettings | None = None,
    max_wait: float | None = None,
) -> Classification:
    """先让模型分一次；报错、超时、输出不合格都退回 `heuristic`，绝不抛给接口。"""
    fallback_text = f"{title}\n{text}" if title else text
    budget = CLASSIFY_TIMEOUT if max_wait is None else max_wait
    try:
        result = await run_once(
            model,
            instructions=CLASSIFY_INSTRUCTIONS,
            prompt=_prompt(text, title),
            output_type=Classification,
            model_settings=model_settings,
            max_wait=budget,
        )
    except Exception as error:  # 超时（asyncio.timeout）、模型报错、输出校验失败都在这儿
        logger.warning("会话分类失败，改用启发式：%s", error)
        return heuristic(fallback_text)
    return _checked(result, fallback_text)
