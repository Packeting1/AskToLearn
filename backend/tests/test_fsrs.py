import pytest

from asktolearn.services import fsrs
from asktolearn.services.fsrs import Memory, Rating

# 参考值由 py-fsrs 5.1.3 生成（默认权重、不加抖动、没有学习步骤、最大间隔 365 天）：
# (距上次的天数, 评分, 稳定度, 难度, 下次间隔天数)。
SEQUENCES = {
    "长期": [
        (0, 3, 3.173, 5.282434422319005, 3),
        (1, 3, 5.869141822641378, 5.272967931287446, 6),
        (2, 3, 10.874358552433954, 5.263544986114632, 11),
        (7, 1, 2.036333910134177, 6.784232087673549, 2),
        (1, 3, 4.092289517337015, 6.767857327381359, 4),
        (9, 2, 7.4467391786813595, 7.273614351182117, 7),
    ],
    "先错后同日": [
        (0, 1, 0.40255, 7.1949, 1),
        (2 / 24, 3, 0.5666983024925972, 7.176636167311107, 1),
        (1 - 2 / 24, 3, 0.7977815576897062, 7.158456348252584, 1),
        (1, 1, 0.389747276244393, 8.058293781563167, 1),
    ],
    "先吃力后同日": [
        (0, 2, 1.18385, 6.488305268471453, 1),
        (0.1, 3, 1.6665899525670382, 6.473291771547592, 2),
        (2, 3, 5.870449140897691, 6.458347336709581, 6),
        (0.5, 2, 4.930246074724877, 7.015520234443133, 5),
    ],
    "同日答错再隔几天": [
        (0, 3, 3.173, 5.282434422319005, 3),
        (0.5, 1, 1.589763507266002, 6.796932579932991, 2),
        (0.4, 3, 2.2380233037692734, 6.780499397376408, 2),
        (4, 3, 9.395700243172882, 6.764141807459585, 9),
    ],
    "超过上限": [
        (0, 3, 3.173, 5.282434422319005, 3),
        (400, 3, 99.93236948750632, 5.272967931287446, 100),
    ],
    "接近上限": [
        (0, 3, 3.173, 5.282434422319005, 3),
        (30, 3, 45.44565639027337, 5.272967931287446, 45),
        (30, 3, 102.27810390127537, 5.263544986114632, 102),
        (30, 3, 156.0503155499073, 5.254165386489613, 156),
        (30, 3, 207.84804390783327, 5.244828933022869, 208),
        (30, 3, 258.2599575055849, 5.2355354272420715, 258),
        (30, 3, 307.62110251174664, 5.226284671587866, 308),
        (30, 3, 356.14462114831565, 5.21707646940967, 356),
        (30, 3, 403.97711286048616, 5.207910624961493, 365),
    ],
}


@pytest.mark.parametrize("name", SEQUENCES)
def test_the_schedule_matches_the_reference_implementation(name: str) -> None:
    memory: Memory | None = None
    for elapsed, grade, stability, difficulty, interval in SEQUENCES[name]:
        rating = Rating(grade)
        if memory is None:
            memory = fsrs.first_review(rating)
        else:
            memory = fsrs.review(memory, rating, elapsed)
        assert memory.stability == pytest.approx(stability, rel=1e-9)
        assert memory.difficulty == pytest.approx(difficulty, rel=1e-9)
        assert fsrs.interval_days(memory.stability) == interval


def test_retrievability_is_ninety_percent_after_one_stability() -> None:
    assert fsrs.retrievability(0, 5) == 1
    assert fsrs.retrievability(5, 5) == pytest.approx(0.9)
    assert fsrs.retrievability(10, 5) == pytest.approx((1 + 19 / 81 * 2) ** -0.5)
    assert fsrs.retrievability(-3, 5) == 1  # 时钟回拨不会得到大于 1 的概率


def test_the_interval_stays_between_one_day_and_a_year() -> None:
    assert fsrs.interval_days(0.1) == 1
    assert fsrs.interval_days(30) == 30
    assert fsrs.interval_days(10_000) == fsrs.MAX_INTERVAL_DAYS


def test_stability_and_difficulty_stay_in_range() -> None:
    memory = fsrs.first_review(Rating.AGAIN)
    for _ in range(40):
        memory = fsrs.review(memory, Rating.AGAIN, 0.5)
    assert memory.stability >= fsrs.MIN_STABILITY
    assert fsrs.MIN_DIFFICULTY <= memory.difficulty <= fsrs.MAX_DIFFICULTY
