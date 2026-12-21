"""题库的表结构。全部 `CREATE TABLE IF NOT EXISTS`，可以重复打开。"""

SCHEMA = """
CREATE TABLE IF NOT EXISTS papers (
    id TEXT PRIMARY KEY,
    subject TEXT NOT NULL,
    year INTEGER NOT NULL,
    title TEXT NOT NULL,
    score_total REAL,
    duration_min INTEGER,
    source TEXT,
    imported_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS papers_subject_year ON papers (subject, year);

-- 材料（英语篇章、完形正文）放大题上，多个小题共享一份时只存一份。
CREATE TABLE IF NOT EXISTS sections (
    id TEXT PRIMARY KEY,
    paper_id TEXT NOT NULL,
    idx INTEGER NOT NULL,
    title TEXT NOT NULL,
    kind TEXT NOT NULL,
    score REAL,
    material TEXT,
    instructions TEXT
);
CREATE INDEX IF NOT EXISTS sections_paper ON sections (paper_id, idx);

-- options / answer / images / tags 都是 JSON；选择题的 answer 是 {"choices": [下标]}，
-- 只留在服务端，列表接口不返回。
CREATE TABLE IF NOT EXISTS questions (
    id TEXT PRIMARY KEY,
    paper_id TEXT NOT NULL,
    section_id TEXT NOT NULL,
    number INTEGER NOT NULL,
    kind TEXT NOT NULL,
    score REAL,
    stem TEXT NOT NULL,
    options TEXT NOT NULL DEFAULT '[]',
    answer TEXT NOT NULL DEFAULT '{}',
    explanation TEXT,
    solution TEXT,
    images TEXT NOT NULL DEFAULT '[]',
    tags TEXT NOT NULL DEFAULT '[]',
    topic TEXT NOT NULL DEFAULT '',
    -- 408 的章（「数据结构」「计算机组成原理」之类），其它科目是 NULL。
    chapter TEXT,
    source TEXT,
    verify TEXT NOT NULL DEFAULT 'single_source',
    retired INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS questions_paper ON questions (paper_id, number);
CREATE INDEX IF NOT EXISTS questions_kind ON questions (kind);
CREATE INDEX IF NOT EXISTS questions_topic ON questions (topic);

-- 考点受控词表：由导入的题自动统计出来，`chapter` 空串表示这一科没有章节（平铺）。
-- 每次导入一份试卷后重建该科的行，其它科不动。
CREATE TABLE IF NOT EXISTS topics (
    subject TEXT NOT NULL,
    chapter TEXT NOT NULL DEFAULT '',
    topic TEXT NOT NULL,
    questions INTEGER NOT NULL,
    PRIMARY KEY (subject, chapter, topic)
);

-- 每次作答都留一份：选择、文字、图片、得分和批改结果。`id` 由客户端给（聊天里是 toolCallId），
-- 同一次作答重发不重复记账。`choice` / `grade` 是 JSON。
CREATE TABLE IF NOT EXISTS attempts (
    owner TEXT NOT NULL DEFAULT '',
    id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    exam_id TEXT,
    choice TEXT,
    text TEXT,
    image_path TEXT,
    elapsed_ms INTEGER,
    viewed_answer INTEGER NOT NULL DEFAULT 0,
    correct INTEGER,
    score REAL,
    max_score REAL,
    grade TEXT,
    created_at TEXT NOT NULL,
    PRIMARY KEY (owner, id)
);
CREATE INDEX IF NOT EXISTS attempts_question ON attempts (owner, question_id, created_at);

-- 主观题的评分表：第一次批改时让模型按参考答案生成并缓存，管理员可以改或重新生成。
CREATE TABLE IF NOT EXISTS rubrics (
    question_id TEXT PRIMARY KEY,
    rubric TEXT NOT NULL,
    source TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- 模拟考试：一份卷子、卷面题号分值和作答。`paper_ids` / `blueprint` 是 JSON。
CREATE TABLE IF NOT EXISTS exams (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    subject TEXT NOT NULL,
    kind TEXT NOT NULL,
    paper_ids TEXT NOT NULL DEFAULT '[]',
    blueprint TEXT NOT NULL DEFAULT '{}',
    duration_min INTEGER NOT NULL,
    total_score REAL NOT NULL,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    submitted_at TEXT,
    graded_at TEXT,
    score REAL,
    created_at TEXT NOT NULL,
    -- 交卷后模型写的行为观察（JSON：text / generated_at）；board_image 是草稿画板截图。
    observation TEXT,
    board_image TEXT
);
CREATE INDEX IF NOT EXISTS exams_subject_status ON exams (subject, status, created_at);

CREATE TABLE IF NOT EXISTS exam_questions (
    exam_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    number INTEGER NOT NULL,
    score REAL NOT NULL,
    PRIMARY KEY (exam_id, question_id)
);
CREATE INDEX IF NOT EXISTS exam_questions_exam ON exam_questions (exam_id, number);

-- 交卷前这里只有学生的作答；`correct` / `score` / `grade` 由交卷和批改写，接口在交卷前不返回。
CREATE TABLE IF NOT EXISTS exam_answers (
    exam_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    choice TEXT,
    text TEXT,
    image_path TEXT,
    elapsed_ms INTEGER,
    viewed_answer INTEGER NOT NULL DEFAULT 0,
    correct INTEGER,
    score REAL,
    grade TEXT,
    -- 作答过程的行为记录（停留、首次作答、改动、画板用量）；交卷前也只返回学生自己的。
    observation TEXT,
    PRIMARY KEY (exam_id, question_id)
);

-- 语义检索的题目向量：每道题一行，`vector` 是 float32 小端（array('f') 的字节）。
-- `text_hash` 是「嵌入文本 + 模型」的指纹，题面或模型变了就重嵌；`model` 变了也重嵌。
CREATE TABLE IF NOT EXISTS question_embeddings (
    question_id TEXT PRIMARY KEY,
    model TEXT NOT NULL,
    text_hash TEXT NOT NULL,
    dim INTEGER NOT NULL,
    vector BLOB NOT NULL,
    created_at TEXT NOT NULL
);

-- 学生给题目打的标记：收藏（star）或不确定（unsure），一题一个。
CREATE TABLE IF NOT EXISTS question_marks (
    owner TEXT NOT NULL DEFAULT '',
    question_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL,
    PRIMARY KEY (owner, question_id)
);

-- 人工校对的修订记录：改了什么、原来是什么。`field` 是 stem / answer / explanation /
-- verify / retired，老值和新值都存成文本，够挂在校对页上回看。
CREATE TABLE IF NOT EXISTS question_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    question_id TEXT NOT NULL,
    field TEXT NOT NULL,
    old_value TEXT,
    new_value TEXT,
    at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS question_revisions_question ON question_revisions (question_id, id);
"""
