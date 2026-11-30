// 點名（/api/class/attend/*、/api/class/rooms/*）。
// 流程：老師在投影頁開始點名 → 螢幕顯示每 15 秒輪換的 4 位數現場碼與 QR → 學生手機輸入或掃碼，
// 連同 GPS 送出。伺服器比對現場碼，並計算與教室的距離：在範圍內＝出席；定位失敗或太遠＝待老師確認。
// 學生經緯度保存兩年作為點名查證（點名影響期末總成績加分，PI 2026-11-29 決定），到期清除；
// 投影頁地圖只送教室附近的點且不帶姓名，範圍外的人只給人數。同一次點名一支手機只能幫一位同學簽到（裝置 cookie）。
// 簽到後老師可隨機抽點，不在場者改為缺席。
import { cookies, fail, json, log, randomToken, setCookie, sha256 } from "./util.mjs";

const CODE_MS = 15e3; // 現場碼輪換週期
const CODE_GRACE = 2; // 另接受前兩組現場碼，最多約 45 秒，留給掃碼後還要登入的同學
const MAX_BAD_CODES = 6; // 同一次點名打錯現場碼的上限，超過就請老師補簽
const GPS_SLACK_M = 100; // 定位精度最多補償 100 m，避免精度很差的定位也算在範圍內
const DEVICE_COOKIE = "cld";
const DEVICE_DAYS = 400;
const LIVE_WINDOW = 6 * 3600e3; // 投影頁重新整理時，接回 6 小時內最近一次點名
const MAP_FACTOR = 3; // 地圖只顯示距教室 3 倍半徑（至少 300 m）內的點
const MAP_MIN_M = 300;
const POSITION_KEEP_MS = 2 * 365 * 86400e3; // 學生座標保存兩年

// 預設教室（台灣時間星期幾 → 教室），投影頁可改。
const DEFAULT_ROOM = {
  dynamics: { 1: "3-401", 3: "2-302" },
  thermodynamics: { 1: "3-307", 4: "3-307" },
};

const taipeiWeekday = (ms = Date.now()) => new Date(ms + 8 * 3600e3).getUTCDay();

async function codeAt(secret, window) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new DataView(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(String(window))));
  return String(mac.getUint32(0) % 10000).padStart(4, "0");
}

function distanceM(lat1, lng1, lat2, lng2) {
  const R = 6371e3;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

const isOpen = (rc, now = Date.now()) => rc.opened_at <= now && now < rc.closes_at;

// 學生座標超過保存期限即清除；老師試簽的位置只在點名進行中保留
async function expirePositions(env, now = Date.now()) {
  await env.CLASS_DB.prepare(
    "UPDATE attendance SET lat = NULL, lng = NULL WHERE lat IS NOT NULL AND roll_call IN (SELECT id FROM roll_calls WHERE opened_at < ?)",
  ).bind(now - POSITION_KEEP_MS).run();
  await env.CLASS_DB.prepare("UPDATE roll_calls SET test_lat = NULL, test_lng = NULL WHERE test_lat IS NOT NULL AND closes_at <= ?").bind(now).run();
}
const num = (v) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

async function rollCall(env, id) {
  return env.CLASS_DB.prepare(
    "SELECT rc.*, rm.name AS room_name, rm.lat, rm.lng, rm.radius_m, c.name AS course_name, c.klass AS course_klass FROM roll_calls rc JOIN courses c ON c.slug = rc.course LEFT JOIN rooms rm ON rm.id = rc.room WHERE rc.id = ?",
  ).bind(Number(id)).first();
}

// ---------- 老師（教師帳號或教室電腦） ----------

async function courseList(env, user) {
  const now = Date.now();
  const { results: courses } = await env.CLASS_DB.prepare(
    `SELECT c.slug, c.name, c.klass,
            (SELECT COUNT(*) FROM roster r WHERE r.course = c.slug AND r.status = 'active') AS active,
            (SELECT id FROM roll_calls rc WHERE rc.course = c.slug AND rc.closes_at > ? ORDER BY rc.id DESC LIMIT 1) AS open_id
       FROM courses c ORDER BY c.slug`,
  ).bind(now).all();
  const { results: rooms } = await env.CLASS_DB.prepare("SELECT id, name, radius_m, lat IS NOT NULL AS located, updated_at FROM rooms ORDER BY id").all();
  const wd = taipeiWeekday(now);
  return json({
    courses: courses.filter((c) => !user.course || c.slug === user.course).map((c) => ({ ...c, defaultRoom: DEFAULT_ROOM[c.slug]?.[wd] ?? null, today: Boolean(DEFAULT_ROOM[c.slug]?.[wd]) })),
    rooms,
  });
}

async function open(env, user, body) {
  const { course, room } = body ?? {};
  const minutes = Math.min(30, Math.max(1, num(body?.minutes) ?? 3));
  const c = await env.CLASS_DB.prepare("SELECT slug FROM courses WHERE slug = ?").bind(course).first();
  if (!c) return fail(404, "no-course", "沒有這門課。");
  if (room && !(await env.CLASS_DB.prepare("SELECT 1 FROM rooms WHERE id = ?").bind(room).first())) return fail(400, "bad-room", "沒有這間教室。");
  const now = Date.now();
  // 同一門課同時只會有一場點名
  await env.CLASS_DB.prepare("UPDATE roll_calls SET closes_at = ? WHERE course = ? AND closes_at > ?").bind(now, course, now).run();
  await expirePositions(env, now);
  const res = await env.CLASS_DB.prepare(
    "INSERT INTO roll_calls (course, room, secret, opened_at, closes_at, opened_by) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(course, room || null, randomToken(), now, now + minutes * 60e3, user.email).run();
  const id = res.meta.last_row_id;
  await log(env, user.email, "rollcall-open", { course, detail: `#${id} ${room ?? "未指定教室"} ${minutes} 分鐘` });
  return json({ id });
}

async function live(env, url) {
  let id = url.searchParams.get("id");
  if (!id) {
    const course = url.searchParams.get("course");
    const last = await env.CLASS_DB.prepare("SELECT id FROM roll_calls WHERE course = ? AND opened_at > ? ORDER BY id DESC LIMIT 1")
      .bind(course, Date.now() - LIVE_WINDOW).first();
    if (!last) return json({ rollCall: null });
    id = last.id;
  }
  const rc = await rollCall(env, id);
  if (!rc) return fail(404, "no-rollcall", "沒有這次點名。");
  const now = Date.now();
  const w = Math.floor(now / CODE_MS);
  if (!isOpen(rc, now)) await expirePositions(env, now);
  const { results } = await env.CLASS_DB.prepare(
    `SELECT r.sid, r.name, r.klass, a.status, a.method, a.reason, a.distance_m, a.accuracy_m, a.spot, a.at, a.lat, a.lng
       FROM roster r LEFT JOIN attendance a ON a.roll_call = ? AND a.sid = r.sid
      WHERE r.course = ? AND r.status = 'active' ORDER BY r.sid`,
  ).bind(rc.id, rc.course).all();
  const by = (s) => results.filter((r) => r.status === s);
  // 地圖：教室附近的點（滑鼠指到才顯示是誰），範圍外只給人數
  const located = rc.lat !== null;
  const near = located ? Math.max(rc.radius_m * MAP_FACTOR, MAP_MIN_M) : 0;
  const withPos = results.filter((r) => r.lat !== null && r.lat !== undefined);
  const points = located
    ? withPos.filter((r) => distanceM(r.lat, r.lng, rc.lat, rc.lng) <= near).map((r) => ({ lat: r.lat, lng: r.lng, status: r.status, acc: r.accuracy_m, sid: r.sid, name: r.name, klass: r.klass, dist: r.distance_m }))
    : [];
  const strip = ({ lat, lng, ...r }) => r;
  return json({
    room: located ? { lat: rc.lat, lng: rc.lng, radius: rc.radius_m, view: near } : null,
    points,
    outside: located ? withPos.length - points.length : 0,
    testPoint: located && rc.test_lat !== null && distanceM(rc.test_lat, rc.test_lng, rc.lat, rc.lng) <= near ? { lat: rc.test_lat, lng: rc.test_lng } : null,
    roster: results.map(({ sid, name, klass, status, reason, distance_m }) => ({ sid, name, klass, status, reason, distance_m })),
    rollCall: {
      id: rc.id, course: rc.course, courseName: rc.course_name, klass: rc.course_klass, room: rc.room, roomName: rc.room_name,
      roomLocated: rc.lat !== null, openedAt: rc.opened_at, closesAt: rc.closes_at, open: isOpen(rc, now),
    },
    now,
    code: isOpen(rc, now) ? await codeAt(rc.secret, w) : null,
    codeEndsAt: (w + 1) * CODE_MS,
    total: results.length,
    present: by("present").length,
    pending: by("pending").map(strip),
    absent: by("absent").map(strip),
    missing: results.filter((r) => !r.status).map(({ sid, name }) => ({ sid, name })),
    spotted: results.filter((r) => r.spot).map(({ sid, name, spot }) => ({ sid, name, spot })),
  });
}

async function setClose(env, user, body, extend) {
  const rc = await rollCall(env, body?.id);
  if (!rc) return fail(404, "no-rollcall", "沒有這次點名。");
  const now = Date.now();
  const minutes = Math.min(30, Math.max(1, num(body?.minutes) ?? 1));
  const closes = extend ? Math.max(now, rc.closes_at) + minutes * 60e3 : Math.min(now, rc.closes_at);
  await env.CLASS_DB.prepare("UPDATE roll_calls SET closes_at = ? WHERE id = ?").bind(closes, rc.id).run();
  if (!extend) await expirePositions(env, now + 1);
  await log(env, user.email, extend ? "rollcall-extend" : "rollcall-close", { course: rc.course, detail: `#${rc.id}${extend ? ` +${minutes} 分鐘` : ""}` });
  return json({ ok: true, closesAt: closes });
}

async function mark(env, user, body) {
  const { sid, status } = body ?? {};
  const rc = await rollCall(env, body?.id);
  if (!rc) return fail(404, "no-rollcall", "沒有這次點名。");
  if (!["present", "absent", "clear"].includes(status)) return fail(400, "bad-status", "狀態不正確。");
  const r = await env.CLASS_DB.prepare("SELECT 1 FROM roster WHERE course = ? AND sid = ?").bind(rc.course, sid).first();
  if (!r) return fail(404, "no-student", "名單中沒有這位同學。");
  if (status === "clear") {
    await env.CLASS_DB.prepare("DELETE FROM attendance WHERE roll_call = ? AND sid = ?").bind(rc.id, sid).run();
  } else {
    // 老師補簽／確認：已有紀錄就只改狀態（保留距離等資訊），沒有就新增一筆手動紀錄
    await env.CLASS_DB.prepare(
      `INSERT INTO attendance (roll_call, sid, status, method, at, updated_by) VALUES (?, ?, ?, 'manual', ?, ?)
       ON CONFLICT (roll_call, sid) DO UPDATE SET status = excluded.status, updated_by = excluded.updated_by`,
    ).bind(rc.id, sid, status, Date.now(), user.email).run();
  }
  await log(env, user.email, "attend-mark", { course: rc.course, sid, detail: `#${rc.id} ${status}` });
  return json({ ok: true });
}

async function spot(env, body) {
  const rc = await rollCall(env, body?.id);
  if (!rc) return fail(404, "no-rollcall", "沒有這次點名。");
  const pick = await env.CLASS_DB.prepare(
    `SELECT a.sid, r.name FROM attendance a JOIN roster r ON r.course = ? AND r.sid = a.sid
      WHERE a.roll_call = ? AND a.status = 'present' AND a.spot IS NULL ORDER BY RANDOM() LIMIT 1`,
  ).bind(rc.course, rc.id).first();
  if (!pick) return fail(404, "none", "已簽到的同學都抽過了。");
  return json(pick);
}

async function spotResult(env, user, body) {
  const { sid, result } = body ?? {};
  const rc = await rollCall(env, body?.id);
  if (!rc) return fail(404, "no-rollcall", "沒有這次點名。");
  if (!["here", "gone"].includes(result)) return fail(400, "bad-result", "結果不正確。");
  const res = await env.CLASS_DB.prepare(
    `UPDATE attendance SET spot = ?, status = CASE WHEN ? = 'gone' THEN 'absent' ELSE status END, updated_by = ? WHERE roll_call = ? AND sid = ?`,
  ).bind(result, result, user.email, rc.id, sid).run();
  if (!res.meta.changes) return fail(404, "no-record", "這位同學沒有簽到紀錄。");
  await log(env, user.email, "attend-spot", { course: rc.course, sid, detail: `#${rc.id} ${result === "here" ? "在場" : "不在場→缺席"}` });
  return json({ ok: true });
}

// ---------- 只限教師帳號 ----------

async function setRoom(env, user, body) {
  const { id } = body ?? {};
  const lat = num(body?.lat);
  const lng = num(body?.lng);
  const radius = num(body?.radius);
  const room = await env.CLASS_DB.prepare("SELECT * FROM rooms WHERE id = ?").bind(id).first();
  if (!room) return fail(404, "no-room", "沒有這間教室。");
  if ((lat === null) !== (lng === null) || (lat !== null && (Math.abs(lat) > 90 || Math.abs(lng) > 180))) return fail(400, "bad-pos", "座標不正確。");
  if (radius !== null && (radius < 20 || radius > 1000)) return fail(400, "bad-radius", "半徑請設在 20 到 1000 公尺之間。");
  await env.CLASS_DB.prepare("UPDATE rooms SET lat = COALESCE(?, lat), lng = COALESCE(?, lng), radius_m = COALESCE(?, radius_m), updated_at = ? WHERE id = ?")
    .bind(lat, lng, radius, Date.now(), id).run();
  const detail = [lat !== null ? `座標已更新（精度 ±${Math.round(num(body?.accuracy) ?? 0)} m）` : "", radius !== null ? `半徑 ${radius} m` : ""].filter(Boolean).join("，");
  await log(env, user.email, "room-set", { detail: `${room.name} ${detail}` });
  return json({ ok: true });
}

async function history(env, url) {
  const course = url.searchParams.get("course");
  const { results: calls } = await env.CLASS_DB.prepare(
    `SELECT rc.id, rc.room, rm.name AS room_name, rc.opened_at, rc.closes_at, rc.opened_by FROM roll_calls rc
       LEFT JOIN rooms rm ON rm.id = rc.room WHERE rc.course = ? ORDER BY rc.opened_at`,
  ).bind(course).all();
  const { results: records } = await env.CLASS_DB.prepare(
    `SELECT a.roll_call, a.sid, a.status, a.method, a.reason, a.distance_m, a.accuracy_m, a.spot, a.at, a.updated_by, a.lat, a.lng
       FROM attendance a JOIN roll_calls rc ON rc.id = a.roll_call WHERE rc.course = ?`,
  ).bind(course).all();
  const { results: roster } = await env.CLASS_DB.prepare("SELECT sid, name, klass, status FROM roster WHERE course = ? ORDER BY sid").bind(course).all();
  const { results: flags } = await env.CLASS_DB.prepare(
    "SELECT at, sid, action, detail FROM events WHERE course = ? AND action IN ('checkin-shared-device', 'checkin-locked') ORDER BY at DESC LIMIT 100",
  ).bind(course).all();
  return json({ calls, records, roster, flags });
}

const STATUS_TEXT = { present: "出席", pending: "待確認", absent: "缺席" };

async function exportCsv(env, url) {
  const course = url.searchParams.get("course");
  const data = await (await history(env, url)).json();
  const fmt = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(5, 16).replace("T", " ");
  const rec = new Map(data.records.map((r) => [`${r.roll_call}|${r.sid}`, r]));
  const esc = (v) => (v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const lines = [["學號", "姓名", "班級", "狀態", ...data.calls.map((c) => fmt(c.opened_at)), "出席次數"].map(esc).join(",")];
  for (const s of data.roster) {
    const cells = data.calls.map((c) => STATUS_TEXT[rec.get(`${c.id}|${s.sid}`)?.status] ?? "");
    lines.push([s.sid, s.name, s.klass, s.status === "active" ? "" : "撤選", ...cells, cells.filter((x) => x === "出席").length].map(esc).join(","));
  }
  return new Response("﻿" + lines.join("\r\n"), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="attendance-${course}.csv"`,
      "cache-control": "no-store",
    },
  });
}

// 刪除整場點名（測試或開錯場），連同出席紀錄
async function remove(env, user, body) {
  const rc = await rollCall(env, body?.id);
  if (!rc) return fail(404, "no-rollcall", "沒有這次點名。");
  const n = await env.CLASS_DB.prepare("SELECT COUNT(*) AS n FROM attendance WHERE roll_call = ?").bind(rc.id).first();
  await env.CLASS_DB.batch([
    env.CLASS_DB.prepare("DELETE FROM attendance WHERE roll_call = ?").bind(rc.id),
    env.CLASS_DB.prepare("DELETE FROM roll_calls WHERE id = ?").bind(rc.id),
  ]);
  const t = new Date(rc.opened_at + 8 * 3600e3).toISOString().slice(5, 16).replace("T", " ");
  await log(env, user.email, "rollcall-delete", { course: rc.course, detail: `#${rc.id} ${t} ${rc.room_name ?? ""}（${n.n} 筆出席紀錄）` });
  return json({ ok: true });
}

// 查證用明細：每筆簽到一行，含座標
async function recordsCsv(env, url) {
  const course = url.searchParams.get("course");
  const { results } = await env.CLASS_DB.prepare(
    `SELECT rc.opened_at, rm.name AS room_name, a.sid, r.name, r.klass, a.status, a.method, a.distance_m, a.accuracy_m, a.reason,
            a.lat, a.lng, a.spot, a.at, a.updated_by
       FROM attendance a JOIN roll_calls rc ON rc.id = a.roll_call LEFT JOIN rooms rm ON rm.id = rc.room
       LEFT JOIN roster r ON r.course = rc.course AND r.sid = a.sid
      WHERE rc.course = ? ORDER BY rc.opened_at, a.sid`,
  ).bind(course).all();
  const fmt = (ms) => (ms ? new Date(ms + 8 * 3600e3).toISOString().slice(0, 19).replace("T", " ") : "");
  const esc = (v) => (v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const SPOT = { here: "在場", gone: "不在" };
  const lines = [["點名時間", "教室", "學號", "姓名", "班級", "狀態", "方式", "距離(m)", "精度(m)", "原因", "緯度", "經度", "抽點", "簽到時間", "老師修改"].join(",")];
  for (const x of results) {
    lines.push([fmt(x.opened_at), x.room_name, x.sid, x.name, x.klass, STATUS_TEXT[x.status] ?? x.status, x.method === "manual" ? "老師補簽" : "GPS",
      x.distance_m, x.accuracy_m, x.reason, x.lat?.toFixed(6), x.lng?.toFixed(6), SPOT[x.spot], fmt(x.at), x.updated_by].map(esc).join(","));
  }
  return new Response("\ufeff" + lines.join("\r\n"), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="attendance-records-${course}.csv"`,
      "cache-control": "no-store",
    },
  });
}

// ---------- 學生 ----------

async function studentStatus(env, user) {
  const now = Date.now();
  const { results: open } = await env.CLASS_DB.prepare(
    `SELECT rc.id, rc.course, c.name AS course_name, rc.closes_at, a.status
       FROM roll_calls rc JOIN roster r ON r.course = rc.course AND r.sid = ? AND r.status = 'active'
       JOIN courses c ON c.slug = rc.course
       LEFT JOIN attendance a ON a.roll_call = rc.id AND a.sid = r.sid
      WHERE rc.opened_at <= ? AND rc.closes_at > ?`,
  ).bind(user.sid, now, now).all();
  const { results: totals } = await env.CLASS_DB.prepare(
    `SELECT rc.course, COUNT(*) AS calls, SUM(a.status = 'present') AS present, SUM(a.status = 'pending') AS pending
       FROM roll_calls rc JOIN roster r ON r.course = rc.course AND r.sid = ? AND r.status = 'active'
       LEFT JOIN attendance a ON a.roll_call = rc.id AND a.sid = r.sid
      WHERE rc.closes_at <= ? OR a.status IS NOT NULL GROUP BY rc.course`,
  ).bind(user.sid, now).all();
  return json({ open, totals });
}

// 判斷位置：在範圍內＝present；定位失敗或太遠＝pending（只算距離，不存座標）
function judge(rc, body) {
  const lat = num(body?.lat);
  const lng = num(body?.lng);
  const acc = num(body?.accuracy);
  if (lat === null || lng === null) return { status: "pending", reason: `nofix:${String(body?.geoError ?? "unknown").slice(0, 20)}`, dist: null, acc };
  if (rc.lat === null || rc.lat === undefined) return { status: "present", reason: "room-unset", dist: null, acc }; // 教室還沒設定座標：只憑現場碼
  const dist = distanceM(lat, lng, rc.lat, rc.lng);
  const ok = dist <= rc.radius_m + Math.min(acc ?? GPS_SLACK_M, GPS_SLACK_M);
  return { status: ok ? "present" : "pending", reason: ok ? null : "far", dist, acc };
}

async function matchCode(calls, code, now) {
  const w = Math.floor(now / CODE_MS);
  for (const c of calls) {
    for (let k = 0; k <= CODE_GRACE; k++) if ((await codeAt(c.secret, w - k)) === code) return c;
  }
  return null;
}

// 老師試簽：用教師帳號在手機上走一次簽到流程，檢查現場碼與距離，不寫入出席紀錄
async function testCheckin(env, body) {
  const now = Date.now();
  const { results: calls } = await env.CLASS_DB.prepare(
    `SELECT rc.*, rm.lat, rm.lng, rm.radius_m, rm.name AS room_name, c.name AS course_name
       FROM roll_calls rc JOIN courses c ON c.slug = rc.course LEFT JOIN rooms rm ON rm.id = rc.room
      WHERE rc.opened_at <= ? AND rc.closes_at > ?`,
  ).bind(now, now).all();
  if (!calls.length) return fail(409, "no-rollcall", "目前沒有進行中的點名。");
  const rc = await matchCode(calls, String(body?.code ?? "").replace(/\D/g, ""), now);
  if (!rc) return fail(400, "bad-code", "現場碼不對或已過期，請輸入螢幕上「目前」的 4 位數。");
  const j = judge(rc, body);
  if (num(body?.lat) !== null && num(body?.lng) !== null) {
    await env.CLASS_DB.prepare("UPDATE roll_calls SET test_lat = ?, test_lng = ? WHERE id = ?").bind(num(body.lat), num(body.lng), rc.id).run();
  }
  const round = (v) => (v === null ? null : Math.round(v));
  return json({ test: true, status: j.status, reason: j.reason, course: rc.course_name, room: rc.room_name, distance: round(j.dist), accuracy: round(j.acc), radius: rc.radius_m });
}

async function checkin(request, env, user, body) {
  const now = Date.now();
  const { results: calls } = await env.CLASS_DB.prepare(
    `SELECT rc.*, rm.lat, rm.lng, rm.radius_m, rm.name AS room_name, c.name AS course_name
       FROM roll_calls rc JOIN roster r ON r.course = rc.course AND r.sid = ? AND r.status = 'active'
       JOIN courses c ON c.slug = rc.course LEFT JOIN rooms rm ON rm.id = rc.room
      WHERE rc.opened_at <= ? AND rc.closes_at > ?`,
  ).bind(user.sid, now, now).all();
  if (!calls.length) return fail(409, "no-rollcall", "目前沒有進行中的點名。點名已結束的話，請下課找老師補簽。");

  const since = Math.min(...calls.map((c) => c.opened_at));
  const bad = await env.CLASS_DB.prepare("SELECT COUNT(*) AS n FROM events WHERE sid = ? AND action = 'checkin-badcode' AND at >= ?").bind(user.sid, since).first();
  if (bad.n >= MAX_BAD_CODES) {
    await log(env, user.email, "checkin-locked", { course: calls[0].course, sid: user.sid });
    return fail(429, "locked", "現場碼錯太多次，這次請直接找老師補簽。");
  }

  const code = String(body?.code ?? "").replace(/\D/g, "");
  const rc = await matchCode(calls, code, now);
  if (!rc) {
    await log(env, user.email, "checkin-badcode", { course: calls[0].course, sid: user.sid, detail: code || "(空白)" });
    return fail(400, "bad-code", "現場碼不對或已過期，請輸入螢幕上「目前」的 4 位數。");
  }

  const prev = await env.CLASS_DB.prepare("SELECT status FROM attendance WHERE roll_call = ? AND sid = ?").bind(rc.id, user.sid).first();
  if (prev?.status === "present") return json({ status: "present", course: rc.course_name, already: true });
  if (prev?.status === "absent") return fail(409, "marked-absent", "老師已把你這次標記為缺席，有問題請直接找老師。");

  // 一機一人：裝置 cookie 第一次簽到時發給，之後沿用
  const headers = {};
  let device = cookies(request)[DEVICE_COOKIE];
  if (!device || device.length < 20) {
    device = randomToken();
    headers["set-cookie"] = setCookie(DEVICE_COOKIE, device, DEVICE_DAYS * 86400);
  }
  const deviceHash = await sha256(device);
  const other = await env.CLASS_DB.prepare("SELECT sid FROM attendance WHERE roll_call = ? AND device_hash = ? AND sid <> ?").bind(rc.id, deviceHash, user.sid).first();
  if (other) {
    await log(env, user.email, "checkin-shared-device", { course: rc.course, sid: user.sid, detail: `#${rc.id} 與 ${other.sid} 同一支手機` });
    return json({ error: "shared-device", message: "這支手機這堂課已經幫另一位同學簽到過了。請用自己的手機簽到，或下課找老師。" }, 409, headers);
  }

  const { status, reason, dist, acc } = judge(rc, body);
  const round = (v) => (v === null ? null : Math.round(v));
  try {
    await env.CLASS_DB.prepare(
      `INSERT INTO attendance (roll_call, sid, status, method, distance_m, accuracy_m, reason, device_hash, at, lat, lng)
       VALUES (?, ?, ?, 'gps', ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (roll_call, sid) DO UPDATE SET status = excluded.status, distance_m = excluded.distance_m,
         accuracy_m = excluded.accuracy_m, reason = excluded.reason, device_hash = excluded.device_hash, at = excluded.at,
         lat = excluded.lat, lng = excluded.lng`,
    ).bind(rc.id, user.sid, status, round(dist), round(acc), reason, deviceHash, now, num(body?.lat), num(body?.lng)).run();
  } catch {
    // 唯一索引擋下：同一支手機剛好同時替兩人簽到
    return json({ error: "shared-device", message: "這支手機這堂課已經幫另一位同學簽到過了。" }, 409, headers);
  }
  await log(env, user.email, "checkin", {
    course: rc.course, sid: user.sid,
    detail: `#${rc.id} ${status}${dist !== null ? ` ${round(dist)} m` : ""}${acc !== null ? ` ±${round(acc)} m` : ""}${reason ? ` ${reason}` : ""}`,
  });
  return json({ status, reason, course: rc.course_name, room: rc.room_name, distance: round(dist), accuracy: round(acc) }, 200, headers);
}

// ---------- 路由 ----------

export async function handleAttend(request, env, url, user, body, path) {
  const method = request.method;
  const staff = user.role === "teacher" || user.role === "classroom";
  if (user.role === "student") {
    if (path === "/attend/status" && method === "GET") return studentStatus(env, user);
    if (path === "/attend/checkin" && method === "POST") return checkin(request, env, user, body);
  }
  if (staff && user.course) {
    // 投影片連結登入的課堂模式只能操作那一門課
    const id = body?.id ?? url.searchParams.get("id");
    const course = id ? (await rollCall(env, id))?.course : body?.course ?? url.searchParams.get("course");
    if (course && course !== user.course) return fail(403, "other-course", "這台電腦是用另一門課的投影片連結登入的，只能操作那門課的點名。");
  }
  if (staff) {
    if (path === "/attend/courses" && method === "GET") return courseList(env, user);
    if (path === "/attend/open" && method === "POST") return open(env, user, body);
    if (path === "/attend/live" && method === "GET") return live(env, url);
    if (path === "/attend/close" && method === "POST") return setClose(env, user, body, false);
    if (path === "/attend/extend" && method === "POST") return setClose(env, user, body, true);
    if (path === "/attend/mark" && method === "POST") return mark(env, user, body);
    if (path === "/attend/spot" && method === "POST") return spot(env, body);
    if (path === "/attend/spot-result" && method === "POST") return spotResult(env, user, body);
  }
  if (user.role === "teacher") {
    if (path === "/attend/checkin" && method === "POST") return testCheckin(env, body);
    if (path === "/rooms/set" && method === "POST") return setRoom(env, user, body);
    if (path === "/attend/history" && method === "GET") return history(env, url);
    if (path === "/attend/export.csv" && method === "GET") return exportCsv(env, url);
    if (path === "/attend/records.csv" && method === "GET") return recordsCsv(env, url);
    if (path === "/attend/delete" && method === "POST") return remove(env, user, body);
  }
  return null;
}
