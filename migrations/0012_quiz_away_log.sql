-- 離開頁面的時間軸：每次離開的 [離開時間, 回來時間]（毫秒；還沒回來是 null）。舊紀錄沒有這欄。
ALTER TABLE quiz_away ADD COLUMN log TEXT;
