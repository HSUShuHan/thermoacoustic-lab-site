-- 實驗作業繳交：每人每門課一份 zip（存在 R2，鍵 lab/<course>/<sid>.zip，重傳覆蓋），另填兩支影片連結。
-- submit_open_at：開放上傳的時間；截止沿用 courses.deadline_at，截止後學生不能再上傳或改連結（老師可代傳）。
ALTER TABLE courses ADD COLUMN submit_open_at INTEGER;
UPDATE courses SET submit_open_at = 1798387200000;   -- 2026-12-28 00:00 台灣時間

CREATE TABLE submissions (
  course      TEXT NOT NULL,
  sid         TEXT NOT NULL,
  topic       TEXT,                    -- 上傳當下登記的題號
  file_key    TEXT,                    -- R2 物件鍵；NULL = 只填了影片連結、還沒上傳檔案
  filename    TEXT,                    -- 學生電腦上的原檔名
  size        INTEGER,
  sha256      TEXT,
  entries     TEXT,                    -- JSON：{n, pdf, tex}，壓縮檔內的檔案數與 PDF、tex 檔數
  uploaded_at INTEGER,
  uploaded_by TEXT,                    -- 上傳者 email（老師代傳時是老師）
  uploads     INTEGER NOT NULL DEFAULT 0,  -- 上傳次數（只保留最後一份）
  video_exp   TEXT,                    -- 實驗影片連結
  video_self  TEXT,                    -- 自述影片連結
  links_at    INTEGER,
  exp_check   TEXT,                    -- JSON {s, note}：存連結時伺服器試開的結果，s = ok / bad / unknown
  self_check  TEXT,
  PRIMARY KEY (course, sid)
);
