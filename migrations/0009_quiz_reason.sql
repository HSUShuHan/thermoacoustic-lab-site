-- 快問快答：選擇題可附「理由」欄，讓學生用一句話說明為什麼選這個答案（不計分）。
ALTER TABLE quiz_questions ADD COLUMN reason INTEGER NOT NULL DEFAULT 0;  -- 1＝這題顯示理由欄
ALTER TABLE quiz_answers ADD COLUMN reason TEXT;                          -- 學生填的理由（最多 300 字）
