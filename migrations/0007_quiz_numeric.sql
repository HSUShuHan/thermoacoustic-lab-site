-- 快問快答加「數字填答」題型（例題推導挖空用）：答案在容許相對誤差內算對。
ALTER TABLE quiz_questions ADD COLUMN kind TEXT NOT NULL DEFAULT 'mc';  -- mc / num
ALTER TABLE quiz_questions ADD COLUMN value REAL;                       -- num：標準答案
ALTER TABLE quiz_questions ADD COLUMN tol REAL;                         -- num：容許相對誤差（0.02 = ±2%）
ALTER TABLE quiz_questions ADD COLUMN unit TEXT;                        -- num：單位（顯示用）
ALTER TABLE quiz_answers ADD COLUMN num REAL;                           -- num 題的作答數值（choice 存 -1）
