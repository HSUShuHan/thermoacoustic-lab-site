-- 回饋區：學生可以留信箱，老師或助理回覆時寄通知給他。
-- lab_members 是實驗室成員名單（姓名對信箱）：表單沒填信箱時用姓名查；之後做 Google 登入時也拿它當名冊。
-- 成員資料不寫在 repo 裡（repo 是公開的），用 wrangler d1 execute 加。
ALTER TABLE lab_feedback ADD COLUMN email TEXT;

CREATE TABLE lab_members (
  email    TEXT PRIMARY KEY,
  name     TEXT NOT NULL,
  active   INTEGER NOT NULL DEFAULT 1,
  added_at INTEGER NOT NULL
);
CREATE INDEX lab_members_name ON lab_members (name);
