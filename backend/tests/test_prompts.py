"""提示词按开关拼装。"""

from asktolearn.agents import prompts
from asktolearn.agents.prompts import build_instructions

ALWAYS = (
    prompts.CORE,
    prompts.EXPLAIN,
    prompts.QUIZ,
    prompts.GENERATIVE_UI,
    prompts.MINDMAP,
    prompts.STUDENT,
    prompts.SUGGEST,
)


def _build(**flags: bool) -> str:
    return build_instructions(
        **{"web": False, "vision": False, "memory": False, "learning": False, **flags}
    )


def test_drills_use_separate_instructions_for_each_stage() -> None:
    assert "两级提示" in prompts.DRILL_QUESTION
    assert "只考摘录" in prompts.DRILL_TRANSFER
    assert "证据不足" in prompts.DRILL_TRANSFER
    assert "两次都有依据" in prompts.DRILL_REPORT
    for prompt in (prompts.DRILL_QUESTION, prompts.DRILL_TRANSFER, prompts.DRILL_REPORT):
        assert "confidence" in prompt and "有把握却答错" in prompt
    assert "自评不代表错因" in prompts.DRILL_REPORT
    assert prompts.DRILL_QUESTION not in _build(learning=True)


def test_the_basic_sections_are_always_there() -> None:
    text = _build()

    assert all(section in text for section in ALWAYS)
    for absent in (
        prompts.BOARD,
        prompts.BANK,
        prompts.PLAN,
        prompts.PROFILE,
        prompts.MEMORY,
        prompts.MEMORY_PROFILE,
    ):
        assert absent not in text


def test_the_generative_ui_section_carries_the_component_reference() -> None:
    # 参考文件由前端组件库生成；这里只确认它被读进来、并且限制了会外泄数据的组件。
    assert "root = Col(" in prompts.GENERATIVE_UI
    assert "@ToAssistant" in prompts.GENERATIVE_UI
    assert "```openui" in prompts.GENERATIVE_UI
    assert "一次回答最多一个围栏" in prompts.GENERATIVE_UI
    assert "Svg(" in prompts.GENERATIVE_UI
    assert "Math(" in prompts.GENERATIVE_UI
    assert "HtmlView(" in prompts.GENERATIVE_UI
    assert "Image(" in prompts.GENERATIVE_UI
    assert "Image 只放联网搜索、抓网页的结果里出现过的图片地址" in prompts.GENERATIVE_UI
    for blocked in ("YouTube(", "Timer(", "DatePicker(", "Code("):
        assert blocked not in prompts.GENERATIVE_UI


def test_the_board_section_needs_vision() -> None:
    assert prompts.BOARD in _build(vision=True)
    assert prompts.BOARD not in _build()


def test_the_web_section_needs_web() -> None:
    assert prompts.WEB_INSTRUCTIONS in _build(web=True)
    assert prompts.WEB_INSTRUCTIONS not in _build()


def test_the_bank_section_needs_a_bank_and_self_made_questions_are_marked() -> None:
    assert prompts.BANK in _build(bank=True)
    assert prompts.BANK not in _build(memory=True, learning=True)
    # 真题和自编题要分得开：自编题在题干末尾标出来。
    assert "「自编」" in prompts.QUIZ
    # 自编题不能让学生靠“答案总在第一个”猜对。
    assert "不要总是放在第一个" in prompts.QUIZ
    assert "干扰项" in prompts.QUIZ
    for tool in ("search_questions", "exam_stats", "pick_weak_questions", "ask_bank_question"):
        assert tool in prompts.BANK


def test_the_plan_section_needs_the_learning_store() -> None:
    assert prompts.PLAN in _build(learning=True)
    assert prompts.PLAN not in _build(memory=True)


def test_profile_wording_needs_the_learning_store() -> None:
    assert prompts.PROFILE in _build(learning=True)
    assert prompts.PROFILE not in _build(memory=True)


def test_profile_can_be_overwritten_and_the_ask_limit_is_separate() -> None:
    # 模型曾把"询问卡最多两次"理解成"画像只能记两次"，两件事要在提示里分开说。
    assert "直接 set_profile 覆盖" in prompts.PROFILE
    assert "画像更新不受此限" in prompts.STUDENT
    assert "set_profile" not in prompts.MEMORY_PROFILE


def test_the_memory_section_needs_memory_and_its_profile_part_needs_learning_too() -> None:
    assert prompts.MEMORY in _build(memory=True)
    assert prompts.MEMORY_PROFILE not in _build(memory=True)
    assert prompts.MEMORY_PROFILE in _build(memory=True, learning=True)
    assert prompts.MEMORY not in _build(learning=True)
    assert prompts.MEMORY_PROFILE not in _build(learning=True)


def test_the_tool_sections_name_their_tools() -> None:
    text = _build(vision=True, memory=True, learning=True)

    for name in (
        "ask_question",
        "show_mindmap",
        "view_board",
        "ask_student",
        "propose_action",
        "forget",
    ):
        assert name in text


def test_the_suggest_section_explains_parameters_and_the_reversible_actions() -> None:
    for name in (
        "year",
        "subject",
        "topic",
        "kind",
        "question_id",
        "date",
        "tab",
        "concept",
        "concepts",
        "text",
    ):
        assert name in prompts.SUGGEST
    for action in ("add_review_concept", "bookmark_answer"):
        assert action in prompts.SUGGEST
    assert "参数只在相关动作上有意义" in prompts.SUGGEST
    assert "无效的参数会被忽略" in prompts.SUGGEST
    assert "需要学生确认" in prompts.SUGGEST
