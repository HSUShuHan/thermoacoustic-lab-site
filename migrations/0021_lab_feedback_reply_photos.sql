-- 回饋區：老師與助理的回覆可以附圖（學生的追問仍只有文字）。
-- 圖存 R2（binding CLASS_FILES），鍵 labfb/<則 id>/r<回覆 id>/<n>.<副檔名>，不會和該則的照片（labfb/<id>/<n>.<副檔名>）撞名。
ALTER TABLE lab_feedback_replies ADD COLUMN photos TEXT NOT NULL DEFAULT '[]';  -- JSON：[{n, key, type, size}]
