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
    source TEXT,
    verify TEXT NOT NULL DEFAULT 'single_source',
    retired INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS questions_paper ON questions (paper_id, number);
CREATE INDEX IF NOT EXISTS questions_kind ON questions (kind);
CREATE INDEX IF NOT EXISTS questions_topic ON questions (topic);
"""
