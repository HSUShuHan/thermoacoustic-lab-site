-- 要按「送出答案」才算作答（沒按視為放棄）：need_submit = 1 的場次，統計、得分與匯出只算按過送出的人。
-- 這個規則上線前的場次是 0，照舊（有選就算）。
-- round_at：最近一次「重新開放」的時間。重新開放後，之前送出過的人仍算已作答，但可以再改、再送出一次。
ALTER TABLE quiz_runs ADD COLUMN need_submit INTEGER NOT NULL DEFAULT 0;
ALTER TABLE quiz_runs ADD COLUMN round_at INTEGER;
