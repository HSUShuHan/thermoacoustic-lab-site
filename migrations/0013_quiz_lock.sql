-- 送出後鎖定答案：quiz_runs.allow_edit = 1 可多次更改（原本的行為）；0 = 學生按「送出答案」後不能再改。
-- quiz_submits 記錄誰按過「送出答案」；老師「重新開放」時清掉，等於新的一輪。
ALTER TABLE quiz_runs ADD COLUMN allow_edit INTEGER NOT NULL DEFAULT 1;
CREATE TABLE quiz_submits (
  run INTEGER NOT NULL,
  sid TEXT NOT NULL,
  at  INTEGER NOT NULL,
  PRIMARY KEY (run, sid)
);
