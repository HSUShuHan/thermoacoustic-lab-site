-- 投影片封面點名連結：每門課一條，連結本身就是登入憑證（只放教師版投影片），D1 只存雜湊。
-- 只在該課上課時段（前 30 分～後 15 分）有效，登入後的課堂模式只能操作這門課。
CREATE TABLE classroom_links (
  course       TEXT PRIMARY KEY REFERENCES courses(slug),
  token_hash   TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  created_by   TEXT NOT NULL,
  last_used_at INTEGER,
  uses         INTEGER NOT NULL DEFAULT 0
);
ALTER TABLE sessions ADD COLUMN course TEXT; -- 投影片連結登入的課堂模式只限這門課
