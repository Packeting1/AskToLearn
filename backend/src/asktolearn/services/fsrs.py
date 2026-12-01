"""FSRS-5 间隔复习算法（纯函数）。

公式和默认权重取自 py-fsrs 5.1.x 与 awesome-fsrs 的 The-Algorithm 页（FSRS-5 一节）。
遗忘曲线固定为 R(t, S) = (1 + FACTOR * t / S) ^ DECAY，t = S 时 R = 0.9。
和参考实现一样不用 Easy，也没有学习步骤：第一次作答直接得到稳定度，下一次复习至少隔一天。
"""

import math
from dataclasses import dataclass
from enum import IntEnum

WEIGHTS = (
    0.40255,
    1.18385,
    3.173,
    15.69105,
    7.1949,
    0.5345,
    1.4604,
    0.0046,
    1.54575,
    0.1192,
    1.01925,
    1.9395,
    0.11,
    0.29605,
    2.2698,
    0.2315,
    2.9898,
    0.51655,
    0.6621,
)
DECAY = -0.5
FACTOR = 19 / 81
RETENTION = 0.9
MAX_INTERVAL_DAYS = 365
MIN_STABILITY = 0.1
MIN_DIFFICULTY = 1.0
MAX_DIFFICULTY = 10.0


class Rating(IntEnum):
    """数值就是公式里的 G；Easy（4）只在难度回归里作为目标出现。"""

    AGAIN = 1
    HARD = 2
    GOOD = 3


@dataclass(frozen=True)
class Memory:
    stability: float  # 天；提取概率从 100% 掉到 90% 所需的时间
    difficulty: float  # 1~10


def _initial_difficulty(grade: int) -> float:
    return WEIGHTS[4] - math.exp(WEIGHTS[5] * (grade - 1)) + 1


def _clamp(stability: float, difficulty: float) -> Memory:
    return Memory(
        max(stability, MIN_STABILITY), min(max(difficulty, MIN_DIFFICULTY), MAX_DIFFICULTY)
    )


def retrievability(elapsed_days: float, stability: float) -> float:
    """隔了 `elapsed_days` 天，此刻还记得的概率。"""
    return (1 + FACTOR * max(elapsed_days, 0.0) / stability) ** DECAY


def interval_days(stability: float) -> int:
    """提取概率降到 `RETENTION` 时的整天数，至少 1 天、至多 `MAX_INTERVAL_DAYS`。"""
    days = round(stability / FACTOR * (RETENTION ** (1 / DECAY) - 1))
    return min(max(days, 1), MAX_INTERVAL_DAYS)


def first_review(rating: Rating) -> Memory:
    return _clamp(WEIGHTS[rating - 1], _initial_difficulty(rating))


def review(memory: Memory, rating: Rating, elapsed_days: float) -> Memory:
    """距上次作答 `elapsed_days` 天后的又一次作答。

    参考实现按整天算提取概率，这里用带小数的天数；不满一天的算同日复习。
    """
    s, d = memory.stability, memory.difficulty
    w = WEIGHTS
    if elapsed_days < 1:
        stability = s * math.exp(w[17] * (rating - 3 + w[18]))
    else:
        r = retrievability(elapsed_days, s)
        if rating == Rating.AGAIN:
            # 取较小者：答错后的稳定度不会比同日答错的结果更高。
            stability = min(
                w[11] * d ** -w[12] * ((s + 1) ** w[13] - 1) * math.exp((1 - r) * w[14]),
                s / math.exp(w[17] * w[18]),
            )
        else:
            hard_penalty = w[15] if rating == Rating.HARD else 1
            stability = s * (
                1
                + math.exp(w[8])
                * (11 - d)
                * s ** -w[9]
                * (math.exp((1 - r) * w[10]) - 1)
                * hard_penalty
            )
    # 线性阻尼后向"首次答 Easy 的初始难度"回归，免得难度越滚越极端。
    damped = d + -w[6] * (rating - 3) * (10 - d) / 9
    difficulty = w[7] * _initial_difficulty(4) + (1 - w[7]) * damped
    return _clamp(stability, difficulty)
