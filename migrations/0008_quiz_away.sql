-- 快問快答：作答期間離開頁面（切到別的 App／分頁、鎖螢幕）的紀錄。只是參考訊號，不是作弊證據。
CREATE TABLE quiz_away (
  run      INTEGER NOT NULL REFERENCES quiz_runs(id),
  sid      TEXT NOT NULL,
  leaves   INTEGER NOT NULL DEFAULT 0,   -- 離開次數
  away_ms  INTEGER NOT NULL DEFAULT 0,   -- 離開的總時間（回到頁面時回報；沒回來就只有次數）
  last_at  INTEGER NOT NULL,
  PRIMARY KEY (run, sid)
);
