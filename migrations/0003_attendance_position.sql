-- 點名期間暫存學生位置，供投影頁地圖顯示；點名結束即清除（見 worker/class/attend.mjs clearPositions）。
ALTER TABLE attendance ADD COLUMN lat REAL;
ALTER TABLE attendance ADD COLUMN lng REAL;
-- 老師試簽的最後位置（地圖上另外標示），同樣在點名結束時清除。
ALTER TABLE roll_calls ADD COLUMN test_lat REAL;
ALTER TABLE roll_calls ADD COLUMN test_lng REAL;
