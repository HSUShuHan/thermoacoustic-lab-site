-- 任務總覽：老師在清單頁（/slides/lab/feedback-admin）看每位學生被交辦的任務做到哪一步、現在等誰。
-- 只有管理 token 讀寫（worker/lab/tasks.mjs，/api/lab/tasks 等），學生看不到。
-- 任務內容與學生姓名只存 D1，不寫在 repo 裡（repo 是公開的）；用清單頁或 scripts/lab-tasks.mjs 建立與更新。
CREATE TABLE lab_tasks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL,
  students   TEXT NOT NULL DEFAULT '',        -- 自由文字：姓名與年級
  pages      TEXT NOT NULL DEFAULT '[]',      -- JSON：這個任務用到的頁面代號（同 lab_feedback.page），例如 ["rms-ringdown"]
  due        TEXT,                            -- YYYY-MM-DD，沒有期限是 NULL
  note       TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'active',  -- active（進行中）、paused（暫停）、done（結束）
  sort       INTEGER NOT NULL DEFAULT 0,      -- 清單上的順序，小的在前
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE lab_task_steps (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id    INTEGER NOT NULL REFERENCES lab_tasks(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,                -- 步驟的順序
  title      TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'todo',    -- todo（待做）、doing（進行中）、done（完成）、skipped（略過）
  note       TEXT NOT NULL DEFAULT '',
  link       TEXT NOT NULL DEFAULT '',        -- 頁面代號，可帶錨點，例如 rms-ringdown#f23；連到 /slides/lab/<代號>#<錨點>
  updated_at INTEGER NOT NULL
);
CREATE INDEX lab_task_steps_task ON lab_task_steps (task_id, seq);
