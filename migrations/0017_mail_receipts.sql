-- 繳交收據信：老師的 Gmail 授權（refresh token 以 MAIL_KEY 加密）與每位同學最後一次寄收據的時間。
CREATE TABLE mail_auth (
  email        TEXT PRIMARY KEY,         -- 授權的老師帳號（寄件人）
  token_enc    TEXT NOT NULL,            -- AES-GCM(MAIL_KEY, refresh token)：base64(iv).base64(密文)
  connected_at INTEGER NOT NULL,
  last_ok_at   INTEGER,                  -- 最近一次寄信成功
  last_error   TEXT                      -- 最近一次寄信失敗的原因
);

ALTER TABLE submissions ADD COLUMN mailed_at INTEGER;
