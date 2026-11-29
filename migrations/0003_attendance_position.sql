-- 學生簽到位置：投影頁地圖與點名查證用，保存兩年後清除（見 worker/class/attend.mjs expirePositions）。
ALTER TABLE attendance ADD COLUMN lat REAL;
ALTER TABLE attendance ADD COLUMN lng REAL;
-- 老師試簽的最後位置（地圖上另外標示），同樣在點名結束時清除。
ALTER TABLE roll_calls ADD COLUMN test_lat REAL;
ALTER TABLE roll_calls ADD COLUMN test_lng REAL;
