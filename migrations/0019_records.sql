-- 學期課堂紀錄：每位學生的課堂作答與點名統計（/class/record，學生只看得到自己的）。
-- Zuvio 時期的紀錄不在本系統，所以學期末把 Zuvio 匯出檔和本系統的紀錄合併成每人一筆快照，
-- 由 scripts/class-records.mjs 匯入；沒有匯入的課程，學生頁顯示「還沒有紀錄」。
CREATE TABLE records (
  course  TEXT NOT NULL REFERENCES courses(slug),
  sid     TEXT NOT NULL,
  data    TEXT NOT NULL,                 -- JSON：need、weight、asof、score、answers[]、days[]（格式見 class-records.mjs）
  updated INTEGER NOT NULL,
  PRIMARY KEY (course, sid)
);
