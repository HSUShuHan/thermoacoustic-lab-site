-- 點名：教室座標、每次點名、出席紀錄、教室電腦配對登入。
-- 隱私：學生的經緯度不落地，只存與教室的距離與定位精度。

CREATE TABLE rooms (
  id         TEXT PRIMARY KEY,           -- 3-401 / 2-302 / 3-307
  name       TEXT NOT NULL,
  lat        REAL,                       -- 由老師手機在教室按「以目前位置設為教室」寫入
  lng        REAL,
  radius_m   INTEGER NOT NULL DEFAULT 150,
  updated_at INTEGER
);
INSERT INTO rooms (id, name) VALUES ('3-401', '三教401'), ('2-302', '二教302'), ('3-307', '三教307');

CREATE TABLE roll_calls (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  course    TEXT NOT NULL REFERENCES courses(slug),
  room      TEXT REFERENCES rooms(id),
  secret    TEXT NOT NULL,               -- 現場碼種子（HMAC），不送到前端
  opened_at INTEGER NOT NULL,
  closes_at INTEGER NOT NULL,            -- 結束點名＝把 closes_at 設為現在
  opened_by TEXT NOT NULL
);
CREATE INDEX roll_calls_course ON roll_calls (course, opened_at);

CREATE TABLE attendance (
  roll_call   INTEGER NOT NULL REFERENCES roll_calls(id),
  sid         TEXT NOT NULL,
  status      TEXT NOT NULL,             -- present / pending（待老師確認）/ absent
  method      TEXT NOT NULL,             -- gps / manual
  distance_m  REAL,
  accuracy_m  REAL,
  reason      TEXT,                      -- pending 的原因：denied / far / nofix …
  device_hash TEXT,                      -- sha256(裝置 cookie)，同一次點名一機一人
  spot        TEXT,                      -- 抽點結果：here / gone
  at          INTEGER NOT NULL,
  updated_by  TEXT,
  PRIMARY KEY (roll_call, sid)
);
CREATE UNIQUE INDEX attendance_device ON attendance (roll_call, device_hash) WHERE device_hash IS NOT NULL;

CREATE TABLE pairings (
  id          TEXT PRIMARY KEY,          -- 放在 QR 網址裡
  pc_hash     TEXT NOT NULL,             -- sha256(教室電腦上的配對 cookie)
  match       TEXT NOT NULL,             -- 兩位數比對碼，電腦與手機各顯示一次
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  approved_by TEXT,
  user_agent  TEXT
);
