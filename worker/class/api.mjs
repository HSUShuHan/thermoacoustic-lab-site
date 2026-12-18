// 課堂互動系統 API（/api/class/*）。目前功能：學校 Google 登入、實驗作業選題與繳交（submit.mjs）、教師後台、點名（attend.mjs）、快問快答（quiz.mjs）。
// 身分：學生以學校 Google 帳號登入（格式見 studentId），學號比對 D1 名冊；教師 email 列在 TEACHER_EMAILS。
// 教室電腦用「課堂模式」（role = classroom）：老師手機掃螢幕上的 QR 核准，或在電腦上用 Google 登入；
// 只能操作點名，看不到成績與匯出，關閉瀏覽器即失效，最長 3 小時，可從後台遠端登出。
// 另有「投影片封面點名連結」（/api/class/go/<token>）：只在該課上課時段有效，登入後只能操作那門課。
// Session：cookie 只放亂數 token，D1 存其 sha256；寫入請求另檢查 Origin（CSRF）。
import { CAPACITY, findTopic, paramFor, topicList } from "./topics.mjs";
import { DAY, cookies, fail, json, log, randomToken, redirect, setCookie, sha256 } from "./util.mjs";
import { handleAttend } from "./attend.mjs";
import { handleQuiz } from "./quiz.mjs";
import { MAX_MB, handleSubmit, handleSubmitUpload, submissionOf, windowOf } from "./submit.mjs";
import { GMAIL_SCOPE, handleMail, saveMailAuth } from "./mail.mjs";

const COOKIE = "cls";
const STATE_COOKIE = "cls_state";
const PAIR_COOKIE = "cls_pair";
const CLASSROOM_HOURS = 3;
const PAIR_MINUTES = 5;
// 上課時段（台灣時間：星期幾、開始、結束）。投影片連結只在 開始前 30 分～結束後 15 分 有效。
const CLASS_SLOTS = {
  dynamics: [[1, "13:10", "15:00"], [3, "14:10", "15:00"]],
  thermodynamics: [[1, "15:10", "17:00"], [4, "11:10", "12:00"]],
};
const LINK_BEFORE_MIN = 30;
const LINK_AFTER_MIN = 15;
const STUDENT_DAYS = 180;
const TEACHER_DAYS = 30;
const PASS = 60;
const MAX_PREFS = 5;

function decodeJwtPayload(jwt) {
  const p = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(p + "=".repeat((4 - (p.length % 4)) % 4));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
}

const teachers = (env) =>
  (env.TEACHER_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

// 學校的 Google 帳號是 學號@mail.ntut.edu.tw 或計網中心手冊寫的 t學號@ntut.org.tw（舊 Google-Mail），
// 都對應同一個學號。學號@ntut.edu.tw 是學校自己的郵件伺服器、不是 Google 帳號，留著接受無妨，畫面上不列。
const studentId = (email) => {
  const m = /^t?(\d{9})@(?:(?:mail\.)?ntut\.edu\.tw|ntut\.org\.tw)$/.exec(email);
  return m ? m[1] : null;
};

async function currentUser(request, env) {
  const token = cookies(request)[COOKIE];
  if (!token) return null;
  const row = await env.CLASS_DB.prepare(
    "SELECT token_hash, email, role, expires_at, course FROM sessions WHERE token_hash = ?",
  ).bind(await sha256(token)).first();
  if (!row || row.expires_at < Date.now()) return null;
  return { email: row.email, role: row.role, sid: studentId(row.email), tokenHash: row.token_hash, course: row.course ?? null };
}

async function startSession(env, email, role, request, { course = null, until = null } = {}) {
  const token = randomToken();
  const ttl = role === "classroom" ? CLASSROOM_HOURS * 3600e3 : (role === "teacher" ? TEACHER_DAYS : STUDENT_DAYS) * DAY;
  const now = Date.now();
  await env.CLASS_DB.prepare(
    "INSERT INTO sessions (token_hash, email, role, created_at, expires_at, user_agent, course) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(await sha256(token), email, role, now, until ? Math.min(until, now + ttl) : now + ttl, (request.headers.get("user-agent") ?? "").slice(0, 300), course).run();
  return setCookie(COOKIE, token, role === "classroom" ? null : ttl / 1000);
}

function safeNext(next) {
  return typeof next === "string" && /^\/class(\/[\w\-./]*)?(\?[\w=&%-]*)?$/.test(next) ? next : "/class/";
}

// ---------- 登入 ----------

async function login(request, env, url) {
  const next = safeNext(url.searchParams.get("next"));
  const as = url.searchParams.get("as");
  const mode = as === "classroom" ? "classroom" : as === "mail" ? "mail" : "";
  // 連接 Gmail（寄繳交通知信）：只有已登入的老師可以發起，另外要 gmail.send 與離線存取
  const teacher = mode === "mail" ? await currentUser(request, env) : null;
  if (mode === "mail" && teacher?.role !== "teacher") return redirect("/class/admin.html");
  if (env.DEV_LOGIN === "1" && url.searchParams.get("dev")) {
    return finishLogin(request, env, url.searchParams.get("dev").toLowerCase(), next, mode);
  }
  if (!env.GOOGLE_CLIENT_ID) return redirect("/class/?err=not-configured");
  const state = randomToken();
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${url.origin}/api/class/auth/callback`,
    response_type: "code",
    scope: mode === "mail" ? `openid email ${GMAIL_SCOPE}` : "openid email profile",
    state,
    prompt: mode === "mail" ? "consent" : "select_account",
    ...(mode === "mail" ? { access_type: "offline", login_hint: teacher.email } : {}),
  });
  return redirect(`https://accounts.google.com/o/oauth2/v2/auth?${q}`, {
    "set-cookie": setCookie(STATE_COOKIE, `${state}|${next}|${mode}`, 600),
  });
}

async function callback(request, env, url) {
  const [state, next, mode] = (cookies(request)[STATE_COOKIE] ?? "").split("|");
  if (!state || state !== url.searchParams.get("state")) return redirect("/class/?err=state");
  if (url.searchParams.get("error")) return redirect("/class/?err=cancelled");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: url.searchParams.get("code") ?? "",
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${url.origin}/api/class/auth/callback`,
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) return redirect("/class/?err=google");
  // id_token 直接由 Google token 端點經 TLS 取得，依 Google 文件可不另驗簽，只檢查欄位。
  const tokens = await res.json();
  const claims = decodeJwtPayload(tokens.id_token);
  const okIss = claims.iss === "accounts.google.com" || claims.iss === "https://accounts.google.com";
  if (!okIss || claims.aud !== env.GOOGLE_CLIENT_ID || claims.exp * 1000 < Date.now() || !claims.email_verified) {
    return redirect("/class/?err=google");
  }
  if (mode === "mail") return finishMailAuth(request, env, tokens, String(claims.email).toLowerCase());
  return finishLogin(request, env, String(claims.email).toLowerCase(), safeNext(next), mode);
}

async function finishLogin(request, env, email, next, mode = "") {
  const clear = setCookie(STATE_COOKIE, "", 0);
  const go = (location, ...setCookies) => {
    const headers = new Headers({ location, "cache-control": "no-store" });
    for (const c of setCookies) headers.append("set-cookie", c);
    return new Response(null, { status: 302, headers });
  };
  if (teachers(env).includes(email) && mode === "classroom") {
    const c = await startSession(env, email, "classroom", request);
    await log(env, email, "login", { detail: "classroom（Google）" });
    return go(next === "/class/" ? "/class/live.html" : next, c, clear);
  }
  if (teachers(env).includes(email)) {
    const c = await startSession(env, email, "teacher", request);
    await log(env, email, "login", { detail: "teacher" });
    return go(next === "/class/" ? "/class/admin.html" : next, c, clear);
  }
  const sid = studentId(email);
  const enrolled = sid
    ? await env.CLASS_DB.prepare("SELECT 1 FROM roster WHERE sid = ? AND status = 'active' LIMIT 1").bind(sid).first()
    : null;
  if (!enrolled) {
    await log(env, email, "login-denied", { sid });
    return redirect(`/class/?err=${sid ? "not-enrolled" : "not-school"}&email=${encodeURIComponent(email)}`, { "set-cookie": clear });
  }
  const c = await startSession(env, email, "student", request);
  await log(env, email, "login", { sid, detail: (request.headers.get("user-agent") ?? "").slice(0, 120) });
  return go(next, c, clear);
}

// 連接 Gmail 的授權回來：發起的必須是已登入的老師，授權的也必須是老師帳號（寄件人）
async function finishMailAuth(request, env, tokens, email) {
  const clear = setCookie(STATE_COOKIE, "", 0);
  const user = await currentUser(request, env);
  if (user?.role !== "teacher" || !teachers(env).includes(email)) {
    return redirect(`/class/admin.html?mail=${encodeURIComponent("要用老師的學校帳號授權。")}#submit`, { "set-cookie": clear });
  }
  try {
    await saveMailAuth(env, tokens, email);
    await log(env, user.email, "mail-connect", { detail: email });
    return redirect("/class/admin.html?mail=ok#submit", { "set-cookie": clear });
  } catch (e) {
    return redirect(`/class/admin.html?mail=${encodeURIComponent(e.message)}#submit`, { "set-cookie": clear });
  }
}

async function logout(request, env) {
  const token = cookies(request)[COOKIE];
  if (token) await env.CLASS_DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  return json({ ok: true }, 200, { "set-cookie": setCookie(COOKIE, "", 0) });
}

// ---------- 選題 ----------

function phaseOf(course, now = Date.now()) {
  if (!course.phase1_at || now < course.phase1_at) return "notyet";
  if (course.phase2_at && now < course.phase2_at) return "phase1";
  if (course.select_end && now >= course.select_end) return "closed";
  return "phase2";
}

const failing = (r) => r.midterm === null || r.midterm < PASS;

// 第一階段只填志願；第二階段開始時先分配，之後全班先選先得。
const canSelect = (course) => phaseOf(course) === "phase2";
const canPrefer = (course, rosterRow) => phaseOf(course) === "phase1" && failing(rosterRow);

// 分配順位：不及格者依期中分數由低到高，缺考排在不及格者最後；同分用 sha256(種子 + 學號) 決定，種子分配前就固定。
async function priorityOrder(env, course) {
  const c = await env.CLASS_DB.prepare("SELECT alloc_seed FROM courses WHERE slug = ?").bind(course).first();
  const { results } = await env.CLASS_DB.prepare(
    `SELECT r.sid, r.name, r.klass, r.midterm, p.topics FROM roster r
       LEFT JOIN preferences p ON p.course = r.course AND p.sid = r.sid
      WHERE r.course = ? AND r.status = 'active' AND (r.midterm IS NULL OR r.midterm < ?)`,
  ).bind(course, PASS).all();
  for (const r of results) {
    r.tie = await sha256(`${c?.alloc_seed ?? ""}:${r.sid}`);
    r.prefs = r.topics ? JSON.parse(r.topics) : [];
    delete r.topics;
  }
  results.sort((a, b) => (a.midterm === null) - (b.midterm === null) || (a.midterm ?? 0) - (b.midterm ?? 0) || (a.tie < b.tie ? -1 : 1));
  results.forEach((r, i) => { r.rank = i + 1; });
  return results;
}

// 依順位逐一給「志願中第一個還有名額的題目」。已有題目的（例如教師先指定）保留原題、占用名額。
async function planAllocation(env, course) {
  const order = await priorityOrder(env, course);
  const { results: regs } = await env.CLASS_DB.prepare("SELECT sid, topic FROM registrations WHERE course = ?").bind(course).all();
  const held = new Map(regs.map((r) => [r.sid, r.topic]));
  const taken = {};
  for (const r of regs) taken[r.topic] = (taken[r.topic] ?? 0) + 1;
  for (const r of order) {
    if (held.has(r.sid)) {
      r.result = held.get(r.sid);
      r.kept = true;
      r.choice = r.prefs.includes(r.result) ? r.prefs.indexOf(r.result) + 1 : null;
      continue;
    }
    const i = r.prefs.findIndex((t) => (taken[t] ?? 0) < CAPACITY);
    r.result = i < 0 ? null : r.prefs[i];
    r.choice = i < 0 ? null : i + 1;
    if (r.result) taken[r.result] = (taken[r.result] ?? 0) + 1;
  }
  return order;
}

// 進入第二階段後第一個請求觸發分配（學生、教師都會觸發）。認領與寫入在同一個 batch（交易）內，只會分配一次。
async function ensureAllocated(env, course) {
  const c = await env.CLASS_DB.prepare("SELECT * FROM courses WHERE slug = ?").bind(course).first();
  if (!c || c.allocated_at || phaseOf(c) === "notyet" || phaseOf(c) === "phase1") return;
  const plan = await planAllocation(env, course);
  const now = Date.now();
  const mine = "(SELECT allocated_at FROM courses WHERE slug = ?) = ?";
  const got = plan.filter((r) => !r.kept && r.result);
  await env.CLASS_DB.batch([
    env.CLASS_DB.prepare("UPDATE courses SET allocated_at = ? WHERE slug = ? AND allocated_at IS NULL").bind(now, course),
    ...got.map((r) => env.CLASS_DB.prepare(
      `INSERT OR IGNORE INTO registrations (course, sid, topic, created_at, updated_at) SELECT ?, ?, ?, ?, ? WHERE ${mine}`,
    ).bind(course, r.sid, r.result, now, now, course, now)),
    ...plan.filter((r) => !r.kept).map((r) => env.CLASS_DB.prepare(
      `INSERT INTO events (at, course, sid, actor, action, detail) SELECT ?, ?, ?, 'system', 'alloc', ? WHERE ${mine}`,
    ).bind(now, course, r.sid, r.result ? `順位 ${r.rank}：第 ${r.choice} 志願 ${r.result}` : `順位 ${r.rank}：志願皆額滿或未填`, course, now)),
  ]);
}

async function counts(env, course) {
  const { results } = await env.CLASS_DB.prepare(
    "SELECT topic, COUNT(*) AS n FROM registrations WHERE course = ? GROUP BY topic",
  ).bind(course).all();
  return Object.fromEntries(results.map((r) => [r.topic, r.n]));
}

async function me(env, user) {
  if (user.role === "teacher" || user.role === "classroom") return json({ email: user.email, role: user.role, course: user.course });
  const { results: rows } = await env.CLASS_DB.prepare(
    `SELECT r.*, c.name AS course_name, c.semester, c.lab_url, c.phase1_at, c.phase2_at, c.select_end, c.deadline_at,
            c.submit_open_at, c.allocated_at, g.topic AS my_topic, p.topics AS prefs
       FROM roster r JOIN courses c ON c.slug = r.course
       LEFT JOIN registrations g ON g.course = r.course AND g.sid = r.sid
       LEFT JOIN preferences p ON p.course = r.course AND p.sid = r.sid
      WHERE r.sid = ? AND r.status = 'active' ORDER BY r.course`,
  ).bind(user.sid).all();
  const courses = [];
  for (const r of rows) {
    const course = { slug: r.course, phase1_at: r.phase1_at, phase2_at: r.phase2_at, select_end: r.select_end };
    if (!r.allocated_at && phaseOf(course) !== "phase1" && phaseOf(course) !== "notyet") {
      await ensureAllocated(env, r.course);
      const g = await env.CLASS_DB.prepare("SELECT topic FROM registrations WHERE course = ? AND sid = ?").bind(r.course, r.sid).first();
      r.my_topic = g?.topic ?? null;
    }
    const taken = await counts(env, r.course);
    const mine = r.my_topic ? findTopic(r.course, r.my_topic) : null;
    const order = failing(r) ? await priorityOrder(env, r.course) : null;
    courses.push({
      slug: r.course,
      name: r.course_name,
      semester: r.semester,
      labUrl: r.lab_url,
      schedule: { phase1: r.phase1_at, phase2: r.phase2_at, selectEnd: r.select_end, deadline: r.deadline_at },
      phase: phaseOf(course),
      priority: failing(r),
      canSelect: canSelect(course),
      canPrefer: canPrefer(course, r),
      prefs: r.prefs ? JSON.parse(r.prefs) : [],
      maxPrefs: MAX_PREFS,
      order: order ? { rank: order.find((o) => o.sid === r.sid)?.rank, total: order.length } : null,
      submit: {
        openAt: r.submit_open_at, deadline: r.deadline_at, window: windowOf(r), enabled: Boolean(env.CLASS_FILES), maxMb: MAX_MB,
        mine: await submissionOf(env, r.course, r.sid),
      },
      mine: mine ? { id: mine.id, title: mine.title, gear: mine.gear, en: { title: mine.en.title, gear: mine.en.gear }, param: paramFor(mine, r.sid) } : null,
      topics: topicList(r.course).map((t) => ({
        id: t.id, title: t.title, gear: t.gear, group: t.group,
        taken: taken[t.id] ?? 0, capacity: CAPACITY,
        preview: paramFor(t, r.sid).text,
        en: { title: t.en.title, gear: t.en.gear, group: t.en.group, preview: paramFor(t, r.sid).textEn },
      })),
    });
  }
  return json({ email: user.email, role: "student", sid: user.sid, name: rows[0]?.name ?? null, courses });
}

async function rosterRow(env, course, sid) {
  return env.CLASS_DB.prepare(
    `SELECT r.*, c.phase1_at, c.phase2_at, c.select_end FROM roster r JOIN courses c ON c.slug = r.course
      WHERE r.course = ? AND r.sid = ? AND r.status = 'active'`,
  ).bind(course, sid).first();
}

async function select(env, user, body) {
  const { course, topic } = body ?? {};
  const r = await rosterRow(env, course, user.sid);
  if (!r) return fail(403, "not-enrolled", "你不在這門課的名單中。");
  if (!findTopic(course, topic)) return fail(400, "bad-topic", "沒有這個題目。");
  await ensureAllocated(env, course);
  if (!canSelect(r)) {
    const phase = phaseOf(r);
    const msg = phase === "phase1" ? "第一階段是填志願，第二階段開始時依分配順位分配題目。"
      : phase === "notyet" ? "選題尚未開放。" : "選題已截止，不能再選題或換題。";
    return fail(403, "closed", msg);
  }
  const now = Date.now();
  const existing = await env.CLASS_DB.prepare("SELECT topic FROM registrations WHERE course = ? AND sid = ?").bind(course, user.sid).first();
  if (existing?.topic === topic) return json({ ok: true });
  // 名額檢查與寫入在同一個 SQL 陳述式內完成，D1 依序執行，不會超收。
  const full = `(SELECT COUNT(*) FROM registrations WHERE course = ? AND topic = ?) < ${CAPACITY}`;
  const res = existing
    ? await env.CLASS_DB.prepare(`UPDATE registrations SET topic = ?, updated_at = ? WHERE course = ? AND sid = ? AND ${full}`)
        .bind(topic, now, course, user.sid, course, topic).run()
    : await env.CLASS_DB.prepare(`INSERT INTO registrations (course, sid, topic, created_at, updated_at) SELECT ?, ?, ?, ?, ? WHERE ${full}`)
        .bind(course, user.sid, topic, now, now, course, topic).run();
  if (!res.meta.changes) return fail(409, "full", "這題剛好額滿了，請換一題。");
  await log(env, user.email, existing ? "switch" : "select", { course, sid: user.sid, detail: existing ? `${existing.topic} → ${topic}` : topic });
  return json({ ok: true });
}

async function cancel(env, user, body) {
  const { course } = body ?? {};
  const r = await rosterRow(env, course, user.sid);
  if (!r) return fail(403, "not-enrolled", "你不在這門課的名單中。");
  if (phaseOf(r) !== "phase2") return fail(403, "closed", "目前不能取消，請聯絡老師。");
  const old = await env.CLASS_DB.prepare("SELECT topic FROM registrations WHERE course = ? AND sid = ?").bind(course, user.sid).first();
  if (!old) return json({ ok: true });
  await env.CLASS_DB.prepare("DELETE FROM registrations WHERE course = ? AND sid = ?").bind(course, user.sid).run();
  await log(env, user.email, "cancel", { course, sid: user.sid, detail: old.topic });
  return json({ ok: true });
}

async function savePrefs(env, user, body) {
  const { course, topics } = body ?? {};
  const r = await rosterRow(env, course, user.sid);
  if (!r) return fail(403, "not-enrolled", "你不在這門課的名單中。");
  if (!canPrefer(r, r)) return fail(403, "closed", phaseOf(r) === "phase1" ? "填志願只開放期中考不及格的同學。" : "現在不是填志願的時間。");
  const list = Array.isArray(topics) ? topics.filter(Boolean) : [];
  if (list.length > MAX_PREFS) return fail(400, "too-many", `最多填 ${MAX_PREFS} 個志願。`);
  if (new Set(list).size !== list.length) return fail(400, "dup", "志願不能重複。");
  if (list.some((t) => !findTopic(course, t))) return fail(400, "bad-topic", "沒有這個題目。");
  if (!list.length) {
    await env.CLASS_DB.prepare("DELETE FROM preferences WHERE course = ? AND sid = ?").bind(course, user.sid).run();
  } else {
    await env.CLASS_DB.prepare(
      `INSERT INTO preferences (course, sid, topics, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (course, sid) DO UPDATE SET topics = excluded.topics, updated_at = excluded.updated_at`,
    ).bind(course, user.sid, JSON.stringify(list), Date.now()).run();
  }
  await log(env, user.email, "prefs", { course, sid: user.sid, detail: list.join(" > ") || "(清空)" });
  return json({ ok: true });
}

// ---------- 教師後台 ----------

async function overview(env, url) {
  const course = url.searchParams.get("course");
  const c = await env.CLASS_DB.prepare("SELECT * FROM courses WHERE slug = ?").bind(course).first();
  if (!c) return fail(404, "no-course", "沒有這門課。");
  await ensureAllocated(env, course);
  const allocated = (await env.CLASS_DB.prepare("SELECT allocated_at FROM courses WHERE slug = ?").bind(course).first())?.allocated_at ?? null;
  const plan = (await planAllocation(env, course)).map(({ tie, ...r }) => r);
  const { results: roster } = await env.CLASS_DB.prepare(
    `SELECT r.sid, r.name, r.klass, r.midterm, r.status, g.topic, g.updated_at,
            (SELECT MAX(at) FROM events e WHERE e.sid = r.sid AND e.action = 'login') AS last_login
       FROM roster r LEFT JOIN registrations g ON g.course = r.course AND g.sid = r.sid
      WHERE r.course = ? ORDER BY r.sid`,
  ).bind(course).all();
  const { results: events } = await env.CLASS_DB.prepare(
    "SELECT at, sid, actor, action, detail FROM events WHERE course = ? OR (course IS NULL AND sid IN (SELECT sid FROM roster WHERE course = ?)) ORDER BY at DESC LIMIT 300",
  ).bind(course, course).all();
  return json({
    course: c,
    phase: phaseOf(c),
    pass: PASS,
    capacity: CAPACITY,
    allocated,
    // 尚未分配時是「現在分配的話」的預覽；分配後保留順位與志願供查證
    plan,
    topics: topicList(course).map(({ id, title, gear, group }) => ({ id, title, gear, group })),
    roster: roster.map((r) => {
      const t = r.topic ? findTopic(course, r.topic) : null;
      return { ...r, param: t ? paramFor(t, r.sid).text : null };
    }),
    events,
  });
}

async function saveSchedule(env, user, body) {
  const { course } = body ?? {};
  const fields = ["phase1_at", "phase2_at", "select_end", "submit_open_at", "deadline_at"];
  const vals = fields.map((f) => (body[f] === null || body[f] === "" ? null : Number(body[f])));
  if (vals.some((v) => v !== null && !Number.isFinite(v))) return fail(400, "bad-time", "時間格式錯誤。");
  const res = await env.CLASS_DB.prepare(
    `UPDATE courses SET ${fields.map((f) => `${f} = ?`).join(", ")} WHERE slug = ?`,
  ).bind(...vals, course).run();
  if (!res.meta.changes) return fail(404, "no-course", "沒有這門課。");
  await log(env, user.email, "admin-schedule", { course, detail: JSON.stringify(Object.fromEntries(fields.map((f, i) => [f, vals[i]]))) });
  return json({ ok: true });
}

async function assign(env, user, body) {
  const { course, sid, topic } = body ?? {};
  const r = await env.CLASS_DB.prepare("SELECT 1 FROM roster WHERE course = ? AND sid = ?").bind(course, sid).first();
  if (!r) return fail(404, "no-student", "名單中沒有這位同學。");
  const now = Date.now();
  if (!topic) {
    await env.CLASS_DB.prepare("DELETE FROM registrations WHERE course = ? AND sid = ?").bind(course, sid).run();
  } else {
    if (!findTopic(course, topic)) return fail(400, "bad-topic", "沒有這個題目。");
    // 教師指定可超過名額（例如同學無法登入時代為登記），前端會先提醒。
    await env.CLASS_DB.prepare(
      `INSERT INTO registrations (course, sid, topic, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (course, sid) DO UPDATE SET topic = excluded.topic, updated_at = excluded.updated_at`,
    ).bind(course, sid, topic, now, now).run();
  }
  await log(env, user.email, "admin-assign", { course, sid, detail: topic ?? "(移除)" });
  return json({ ok: true });
}

async function exportCsv(env, url) {
  const course = url.searchParams.get("course");
  const { results } = await env.CLASS_DB.prepare(
    `SELECT r.sid, r.name, r.klass, r.midterm, r.status, g.topic, g.updated_at FROM roster r
       LEFT JOIN registrations g ON g.course = r.course AND g.sid = r.sid WHERE r.course = ? ORDER BY g.topic, r.sid`,
  ).bind(course).all();
  const esc = (v) => (v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const fmt = (ms) => (ms ? new Date(ms + 8 * 3600e3).toISOString().slice(0, 16).replace("T", " ") : "");
  const lines = [["學號", "姓名", "班級", "期中", "狀態", "題號", "題目", "指定參數", "登記時間"].join(",")];
  for (const r of results) {
    const t = r.topic ? findTopic(course, r.topic) : null;
    lines.push([r.sid, r.name, r.klass, r.midterm ?? "缺考", r.status === "active" ? "" : "撤選", r.topic, t?.title, t ? paramFor(t, r.sid).text : "", fmt(r.updated_at)].map(esc).join(","));
  }
  return new Response("﻿" + lines.join("\r\n"), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="lab-${course}.csv"`,
      "cache-control": "no-store",
    },
  });
}

// ---------- 教室電腦配對登入 ----------
// 電腦按「開始」→ 螢幕顯示 QR（/class/approve.html?id=…）與兩位數比對碼 → 老師手機（已登入教師）核准
// → 電腦輪詢取得課堂模式 session。配對 cookie 只在發起的那台電腦上，QR 被拍走也無法在別台電腦登入。

async function pairStart(request, env) {
  const now = Date.now();
  await env.CLASS_DB.prepare("DELETE FROM pairings WHERE expires_at < ?").bind(now).run();
  const id = randomToken().slice(0, 16);
  const pc = randomToken();
  const match = String(10 + (crypto.getRandomValues(new Uint8Array(1))[0] % 90));
  await env.CLASS_DB.prepare(
    "INSERT INTO pairings (id, pc_hash, match, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(id, await sha256(pc), match, now, now + PAIR_MINUTES * 60e3, (request.headers.get("user-agent") ?? "").slice(0, 300)).run();
  return json({ id, match, expiresAt: now + PAIR_MINUTES * 60e3 }, 200, { "set-cookie": setCookie(PAIR_COOKIE, pc, PAIR_MINUTES * 60) });
}

async function pairPoll(request, env) {
  const pc = cookies(request)[PAIR_COOKIE];
  if (!pc) return json({ status: "expired" });
  const row = await env.CLASS_DB.prepare("SELECT * FROM pairings WHERE pc_hash = ?").bind(await sha256(pc)).first();
  if (!row || row.expires_at < Date.now()) return json({ status: "expired" });
  if (!row.approved_by) return json({ status: "waiting" });
  await env.CLASS_DB.prepare("DELETE FROM pairings WHERE id = ?").bind(row.id).run();
  const c = await startSession(env, row.approved_by, "classroom", request);
  await log(env, row.approved_by, "login", { detail: "classroom（手機核准）" });
  const headers = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  headers.append("set-cookie", c);
  headers.append("set-cookie", setCookie(PAIR_COOKIE, "", 0));
  return new Response(JSON.stringify({ status: "ok" }), { headers });
}

async function pairInfo(env, url) {
  const row = await env.CLASS_DB.prepare("SELECT match, created_at, expires_at, approved_by, user_agent FROM pairings WHERE id = ?")
    .bind(url.searchParams.get("id") ?? "").first();
  if (!row || row.expires_at < Date.now()) return fail(404, "expired", "這個 QR 已過期，請在教室電腦上重新產生。");
  return json({ match: row.match, createdAt: row.created_at, approved: Boolean(row.approved_by), userAgent: row.user_agent });
}

async function pairApprove(env, user, body) {
  const res = await env.CLASS_DB.prepare("UPDATE pairings SET approved_by = ? WHERE id = ? AND expires_at > ? AND approved_by IS NULL")
    .bind(user.email, body?.id ?? "", Date.now()).run();
  if (!res.meta.changes) return fail(404, "expired", "這個 QR 已過期或已使用，請在教室電腦上重新產生。");
  return json({ ok: true });
}

// ---------- 投影片封面點名連結 ----------

// 現在若在該課的連結有效時段內，回傳時段結束時間（ms），否則 null
function slotUntil(course, now = Date.now()) {
  const t = new Date(now + 8 * 3600e3);
  const mins = t.getUTCHours() * 60 + t.getUTCMinutes();
  const toMin = (hm) => { const [h, m] = hm.split(":").map(Number); return h * 60 + m; };
  for (const [wd, start, end] of CLASS_SLOTS[course] ?? []) {
    const from = toMin(start) - LINK_BEFORE_MIN;
    const to = toMin(end) + LINK_AFTER_MIN;
    if (t.getUTCDay() === wd && mins >= from && mins <= to) return now + (to - mins) * 60e3;
  }
  return null;
}

async function linkLogin(request, env, token, url) {
  const row = await env.CLASS_DB.prepare("SELECT * FROM classroom_links WHERE token_hash = ?").bind(await sha256(token)).first();
  if (!row) {
    await log(env, "(投影片連結)", "link-denied", { detail: "連結無效或已作廢" });
    return redirect("/class/live.html?linkerr=invalid");
  }
  // Concept Quiz 頁的「快問快答」按鈕：?quiz=Ch5.3 → 開快問快答投影頁、選好那一組（老師再按開始作答）。
  // 快問快答按鈕不限上課時段（PI 2026-12-07）；封面「開始點名」仍只在上課時段有效。
  // ?quiz=Ch5.3 → Ch5_ConceptQuiz 第 3 組；?quiz=Ex.5-7a → 例題 5-7 推導挖空第 a 格
  const q = url.searchParams.get("quiz") ?? "";
  const m = /^(Ch[0-9-]+)\.(\d{1,2})$/.exec(q);
  const ex = /^Ex\.(\d{1,2}-\d{1,2}[a-z]?)$/.exec(q);
  const set = m ? `${row.course}/${m[1]}_ConceptQuiz/${m[2].padStart(2, "0")}` : ex ? `${row.course}/Ex/${ex[1]}` : null;
  const quiz = set && (await env.CLASS_DB.prepare("SELECT 1 FROM quiz_sets WHERE id = ?").bind(set).first());
  const until = slotUntil(row.course) ?? (quiz ? Date.now() + CLASSROOM_HOURS * 3600e3 : null);
  if (!until) {
    await log(env, row.created_by, "link-denied", { course: row.course, detail: "非上課時段" });
    return redirect(`/class/live.html?linkerr=time&course=${row.course}`);
  }
  const c = await startSession(env, row.created_by, "classroom", request, { course: row.course, until });
  await env.CLASS_DB.prepare("UPDATE classroom_links SET uses = uses + 1, last_used_at = ? WHERE course = ?").bind(Date.now(), row.course).run();
  await log(env, row.created_by, "login", { course: row.course, detail: `classroom（投影片${quiz ? "快問快答" : "點名"}連結）${(request.headers.get("user-agent") ?? "").slice(0, 80)}` });
  if (quiz) return redirect(`/class/quiz-live.html?set=${encodeURIComponent(set)}`, { "set-cookie": c });
  return redirect(`/class/live.html?course=${row.course}`, { "set-cookie": c });
}

async function links(env) {
  const { results } = await env.CLASS_DB.prepare(
    "SELECT c.slug AS course, c.name, l.created_at, l.created_by, l.last_used_at, l.uses FROM courses c LEFT JOIN classroom_links l ON l.course = c.slug ORDER BY c.slug",
  ).all();
  return json({ links: results.map((r) => ({ ...r, active: r.created_at !== null, slots: CLASS_SLOTS[r.course] ?? [] })), before: LINK_BEFORE_MIN, after: LINK_AFTER_MIN });
}

async function revokeLink(env, user, body) {
  const res = await env.CLASS_DB.prepare("DELETE FROM classroom_links WHERE course = ?").bind(body?.course ?? "").run();
  await env.CLASS_DB.prepare("DELETE FROM sessions WHERE role = 'classroom' AND course = ?").bind(body?.course ?? "").run();
  await log(env, user.email, "link-revoke", { course: body?.course, detail: res.meta.changes ? "已作廢" : "本來就沒有連結" });
  return json({ ok: true });
}

async function classroomSessions(env) {
  const { results } = await env.CLASS_DB.prepare(
    "SELECT substr(token_hash, 1, 12) AS id, email, created_at, expires_at, user_agent, course FROM sessions WHERE role = 'classroom' AND expires_at > ? ORDER BY created_at DESC",
  ).bind(Date.now()).all();
  return json({ sessions: results });
}

async function classroomLogout(env, user, body) {
  const id = typeof body?.id === "string" && /^[0-9a-f]{12}$/.test(body.id) ? body.id : null;
  const res = id
    ? await env.CLASS_DB.prepare("DELETE FROM sessions WHERE role = 'classroom' AND substr(token_hash, 1, 12) = ?").bind(id).run()
    : await env.CLASS_DB.prepare("DELETE FROM sessions WHERE role = 'classroom'").run();
  await log(env, user.email, "classroom-logout", { detail: id ? `1 台（${id}）` : `全部（${res.meta.changes} 台）` });
  return json({ ok: true, count: res.meta.changes });
}

// ---------- 我的課堂紀錄 ----------

// 學期課堂作答與點名統計（records，由 scripts/class-records.mjs 匯入）。
// 學生只看得到自己的；老師不帶 sid 時拿到各課名單與摘要，用 ?sid= 預覽任一位；教室電腦會投影，不給看。
async function record(env, user, url) {
  if (user.role === "classroom") return fail(403, "forbidden", "教室電腦不能看個人紀錄。");
  const sid = user.role === "teacher" ? url.searchParams.get("sid") : user.sid;
  if (!sid) {
    const { results } = await env.CLASS_DB.prepare(
      `SELECT x.course, x.sid, x.data, c.name AS course_name, r.name, r.klass
         FROM records x JOIN courses c ON c.slug = x.course
         JOIN roster r ON r.course = x.course AND r.sid = x.sid
        WHERE r.status = 'active' ORDER BY x.course, x.sid`,
    ).all();
    const count = (a) => a.filter((v) => v.ok).length;
    return json({
      sid: null,
      name: null,
      courses: [],
      roster: results.map((r) => {
        const d = JSON.parse(r.data);
        const qs = d.answers.flatMap((a) => a.qs ?? []);
        return { course: r.course, courseName: r.course_name, sid: r.sid, name: r.name, klass: r.klass,
          done: count(d.answers), total: d.answers.length, score: d.score, here: count(d.days), days: d.days.length,
          right: qs.filter((q) => q.s === "ok").length, graded: qs.filter((q) => q.s === "ok" || q.s === "x").length };
      }),
    });
  }
  const { results } = await env.CLASS_DB.prepare(
    `SELECT x.course, x.data, x.updated, c.name AS course_name, c.semester, r.name
       FROM records x JOIN courses c ON c.slug = x.course
       JOIN roster r ON r.course = x.course AND r.sid = x.sid
      WHERE x.sid = ? AND r.status = 'active' ORDER BY x.course`,
  ).bind(sid).all();
  return json({
    sid,
    name: results[0]?.name ?? null,
    courses: results.map((r) => ({ slug: r.course, name: r.course_name, semester: r.semester, updated: r.updated, ...JSON.parse(r.data) })),
  });
}

// ---------- 路由 ----------

export async function handleClassApi(request, env, url, ctx) {
  const path = url.pathname.slice("/api/class".length);
  const method = request.method;

  if (path === "/auth/login" && method === "GET") return login(request, env, url);
  if (path === "/auth/callback" && method === "GET") return callback(request, env, url);
  if (path.startsWith("/go/") && method === "GET") return linkLogin(request, env, path.slice(4), url);

  if (method === "POST" && request.headers.get("origin") !== url.origin) return fail(403, "origin", "來源不符。");

  if (path === "/pair/start" && method === "POST") return pairStart(request, env);
  if (path === "/pair/poll" && method === "POST") return pairPoll(request, env);

  const user = await currentUser(request, env);
  if (path === "/auth/logout" && method === "POST") return logout(request, env);
  if (!user) return fail(401, "login", "請先登入。");
  if (method === "POST" && (path === "/lab/submit" || path === "/admin/submit")) {
    const res = await handleSubmitUpload(request, env, url, user, path, ctx);
    if (res) return res;
  }

  const body = method === "POST" ? await request.json().catch(() => null) : null;
  if (path === "/me" && method === "GET") return me(env, user);
  if (path === "/record" && method === "GET") return record(env, user, url);
  if (path.startsWith("/attend/") || path.startsWith("/rooms/")) {
    const res = await handleAttend(request, env, url, user, body, path);
    if (res) return res;
  }
  if (path.startsWith("/quiz/")) {
    const res = await handleQuiz(request, env, url, user, body, path);
    if (res) return res;
  }
  if (path.startsWith("/lab/") || path.startsWith("/admin/sub")) {
    const res = await handleSubmit(request, env, url, user, body, path, ctx);
    if (res) return res;
  }
  if (path.startsWith("/admin/mail")) {
    const res = await handleMail(request, env, url, user, body, path);
    if (res) return res;
  }
  if (user.role === "student") {
    if (path === "/lab/select" && method === "POST") return select(env, user, body);
    if (path === "/lab/cancel" && method === "POST") return cancel(env, user, body);
    if (path === "/lab/prefs" && method === "POST") return savePrefs(env, user, body);
  }
  if (user.role === "teacher") {
    if (path === "/admin/overview" && method === "GET") return overview(env, url);
    if (path === "/admin/schedule" && method === "POST") return saveSchedule(env, user, body);
    if (path === "/admin/assign" && method === "POST") return assign(env, user, body);
    if (path === "/admin/export.csv" && method === "GET") return exportCsv(env, url);
    if (path === "/pair/info" && method === "GET") return pairInfo(env, url);
    if (path === "/pair/approve" && method === "POST") return pairApprove(env, user, body);
    if (path === "/admin/classrooms" && method === "GET") return classroomSessions(env);
    if (path === "/admin/links" && method === "GET") return links(env);
    if (path === "/admin/links/revoke" && method === "POST") return revokeLink(env, user, body);
    if (path === "/admin/classrooms/logout" && method === "POST") return classroomLogout(env, user, body);
  }
  return fail(404, "not-found", "找不到這個功能。");
}
