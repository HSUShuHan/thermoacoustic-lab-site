-- 快問快答：題組（由 Zuvio 題庫 CSV 匯入）、每次作答、學生答案。
-- 題目文字照 CSV（ASCII 寫法）；正式題目以投影片為準，手機上的文字只是方便對照。

CREATE TABLE quiz_sets (
  id       TEXT PRIMARY KEY,             -- thermodynamics/Ch7_ConceptQuiz/03
  course   TEXT NOT NULL REFERENCES courses(slug),
  source   TEXT NOT NULL,                -- 來源檔名（Ch7_ConceptQuiz）
  pos      INTEGER NOT NULL,             -- 在來源檔中的順序
  title    TEXT NOT NULL                 -- 7-2 Concept Quiz (The Increase of Entropy Principle)
);
CREATE INDEX quiz_sets_course ON quiz_sets (course, source, pos);

CREATE TABLE quiz_questions (
  set_id   TEXT NOT NULL REFERENCES quiz_sets(id),
  n        INTEGER NOT NULL,             -- 題號 1, 2, 3 …
  stem     TEXT NOT NULL,
  options  TEXT NOT NULL,                -- JSON 陣列（含 "A. " 前綴）
  answer   INTEGER NOT NULL,             -- 0 起算
  points   INTEGER NOT NULL,
  PRIMARY KEY (set_id, n)
);

CREATE TABLE quiz_runs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  course     TEXT NOT NULL REFERENCES courses(slug),
  set_id     TEXT NOT NULL REFERENCES quiz_sets(id),
  opened_at  INTEGER NOT NULL,
  closes_at  INTEGER NOT NULL,           -- 結束作答＝設為現在；預設開啟後 30 分鐘自動截止
  revealed   INTEGER NOT NULL DEFAULT 0, -- 已公布答案
  opened_by  TEXT NOT NULL
);
CREATE INDEX quiz_runs_course ON quiz_runs (course, opened_at);

CREATE TABLE quiz_answers (
  run    INTEGER NOT NULL REFERENCES quiz_runs(id),
  sid    TEXT NOT NULL,
  n      INTEGER NOT NULL,
  choice INTEGER NOT NULL,               -- 0 起算
  at     INTEGER NOT NULL,
  PRIMARY KEY (run, sid, n)
);
