-- 實驗作業改為志願序：第一階段不及格者填志願，第二階段開始時依期中分數由低到高分配。
CREATE TABLE preferences (
  course     TEXT NOT NULL,
  sid        TEXT NOT NULL,
  topics     TEXT NOT NULL,              -- JSON 陣列，依志願順序，最多 5 個題號
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (course, sid)
);

ALTER TABLE courses ADD COLUMN alloc_seed TEXT;     -- 同分時的排序亂數種子（分配前就固定）
ALTER TABLE courses ADD COLUMN allocated_at INTEGER; -- 已分配的時間；NULL = 尚未分配
UPDATE courses SET alloc_seed = lower(hex(randomblob(16)));
