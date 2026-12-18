-- 實驗室內部文件（量測須知、給學生的回饋頁）的回饋區：學生在頁面上打字、傳照片，老師與助理在同一則底下回覆。
-- 頁面本身是 staticrypt 加密的靜態頁（public/slides/lab/）；API 在 worker/lab/feedback.mjs，以頁面內嵌的 token 驗證。
-- 照片存 R2（binding CLASS_FILES），鍵 labfb/<id>/<n>.<副檔名>；大型量測資料不走這裡，照舊放 NAS。
CREATE TABLE lab_feedback (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at    INTEGER NOT NULL,
  page          TEXT NOT NULL,               -- 頁面代號，例如 rms-guide
  section       TEXT,                        -- 該節的錨點 id
  section_title TEXT,                        -- 送出當下該節的標題
  kind          TEXT NOT NULL,               -- question（提問）、report（回報，等回覆）、done（完成一步）、note（其他）
  author        TEXT,                        -- 學生自己填的姓名
  body          TEXT NOT NULL,
  nas_files     TEXT,                        -- 資料檔在 NAS 上的檔名
  ai_answer     TEXT,                        -- 學生照著做的 AI 回答（若有）
  photos        TEXT NOT NULL DEFAULT '[]',  -- JSON：[{n, key, type, size}]
  status        TEXT NOT NULL DEFAULT 'open' -- open、answered、closed
);
CREATE INDEX lab_feedback_page ON lab_feedback (page, created_at);

CREATE TABLE lab_feedback_replies (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  feedback_id INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  author      TEXT NOT NULL,                 -- teacher、assistant（AI 助理）、student
  body        TEXT NOT NULL
);
CREATE INDEX lab_feedback_replies_fid ON lab_feedback_replies (feedback_id, created_at);
