-- 同一位同學兩台裝置（手機＋平板）同步：
-- quiz_images.strokes：手寫板的筆畫（JSON），另一台裝置拿來接著寫；照片與舊紀錄是 NULL。
-- sessions.quiz_seen_at：這台裝置最近一次開著作答頁的時間；一台切到背景時，另一台還開著就不算離開頁面。
ALTER TABLE quiz_images ADD COLUMN strokes TEXT;
ALTER TABLE sessions ADD COLUMN quiz_seen_at INTEGER;
