-- 快問快答理由欄的「手寫或拍照」模式（不能打字）。
-- quiz_questions.reason：0 沒有、1 打字、2 手寫或拍照；quiz_runs.reason_mode：老師開題時指定（NULL＝照題目設定）。
-- 圖片先以 base64 存在 D1（R2 尚未啟用）：手寫 PNG 約 10–30 KB，照片在手機端壓成 JPEG 約 100–250 KB。
ALTER TABLE quiz_runs ADD COLUMN reason_mode INTEGER;
CREATE TABLE quiz_images (
  run   INTEGER NOT NULL REFERENCES quiz_runs(id),
  sid   TEXT NOT NULL,
  n     INTEGER NOT NULL,
  kind  TEXT NOT NULL,              -- draw（手寫板）/ photo（拍照）
  mime  TEXT NOT NULL,
  data  TEXT NOT NULL,              -- base64
  at    INTEGER NOT NULL,
  PRIMARY KEY (run, sid, n)
);
