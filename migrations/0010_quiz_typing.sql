-- 快問快答理由欄的輸入過程：{ n: 輸入事件數, max: 單次最多增加的字數, ms: 從第一次到最後一次輸入的時間, log: [[毫秒, 當下字數], …] }
-- 用來分辨逐字輸入和一次貼入一大段（部分 Android 鍵盤的剪貼簿鍵、語音輸入擋不掉）。只是參考。
ALTER TABLE quiz_answers ADD COLUMN typing TEXT;
