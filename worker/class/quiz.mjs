// 快問快答（/api/class/quiz/*）。
// 流程：老師在投影頁選一組題目按「開始作答」→ 學生手機作答（一組通常 3 題，截止前可改）→
// 老師按「結束作答」→「公布答案」，投影顯示各選項人數與正解，學生手機顯示自己的對錯與得分。
// 題目由 Zuvio 題庫 CSV 或例題挖空 JSON 匯入（scripts/class-quiz-import.mjs）；分數＝答對題目的配分加總。
// 題型：mc 選擇題；num 數字填答（例題推導挖空），與標準答案的相對誤差在 tol 內算對。
// 選擇題可加理由欄（quiz_questions.reason = 1）：學生用一句話說明，不計分；結束作答後投影頁可匿名顯示。
import { fail, json, log } from "./util.mjs";

const DEFAULT_MINUTES = 5; // 預設作答時間；投影頁可用拉桿或輸入框指定（0.5～60 分鐘），時間到自動截止
const MAX_MINUTES = 60;
const runMs = (v) => {
  const m = Number(v);
  return (Number.isFinite(m) && m > 0 ? Math.min(MAX_MINUTES, Math.max(0.5, m)) : DEFAULT_MINUTES) * 60e3;
};
const LIVE_WINDOW = 6 * 3600e3; // 投影頁／學生頁接回 6 小時內最近一次作答

const isOpen = (run, now = Date.now()) => run.opened_at <= now && now < run.closes_at;

async function questions(env, setId) {
  const { results } = await env.CLASS_DB.prepare("SELECT n, stem, options, answer, points, kind, value, tol, unit, reason FROM quiz_questions WHERE set_id = ? ORDER BY n").bind(setId).all();
  return results.map((q) => ({ ...q, options: JSON.parse(q.options) }));
}

// a = { choice, num }
function isCorrect(q, a) {
  if (!a) return false;
  if (q.kind === "num") return a.num !== null && Math.abs(a.num - q.value) <= Math.max((q.tol ?? 0.02) * Math.abs(q.value), 1e-9);
  return a.choice === q.answer;
}
const sig4 = (x) => Number(Number(x).toPrecision(4));
// 題目送到前端的共同欄位（不含正解）
const pub = (q) => ({ n: q.n, kind: q.kind, stem: q.stem, options: q.options, points: q.points, unit: q.unit, reason: Boolean(q.reason) });
// 理由欄輸入過程的摘要。可疑＝單次輸入一口氣增加 BULK_CHARS 個字以上，或整段理由只用很少幾次輸入就出現
// （逐字打字、注音／拼音選字每按一鍵都算一次輸入，所以正常打字的次數會遠多於字數）。
const BULK_CHARS = 15;
function typingInfo(reason, raw) {
  if (!reason || !raw) return null;
  let t;
  try { t = JSON.parse(raw); } catch { return null; }
  const len = [...reason].length;
  return { secs: Math.round((t.ms ?? 0) / 1000), n: t.n ?? 0, max: t.max ?? 0, len, flag: (t.max ?? 0) >= BULK_CHARS || (len >= BULK_CHARS && (t.n ?? 0) <= 3) };
}
function cleanTyping(t) {
  if (!t || typeof t !== "object") return null;
  const int = (v, hi) => Math.min(hi, Math.max(0, Math.round(Number(v) || 0)));
  const log = Array.isArray(t.log) ? t.log.slice(0, 600).map((e) => [int(e?.[0], 36e5), int(e?.[1], 2000)]) : [];
  return JSON.stringify({ n: int(t.n, 1e5), max: int(t.max, 2000), ms: int(t.ms, 36e5), log });
}

// 投影頁的理由不照學號順序排，避免從順序猜出是誰
const mix = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

async function getRun(env, id) {
  return env.CLASS_DB.prepare(
    "SELECT q.*, s.title, s.source, c.name AS course_name FROM quiz_runs q JOIN quiz_sets s ON s.id = q.set_id JOIN courses c ON c.slug = q.course WHERE q.id = ?",
  ).bind(Number(id)).first();
}

// ---------- 老師（教師帳號或教室電腦） ----------

async function sets(env, url) {
  const course = url.searchParams.get("course");
  const { results } = await env.CLASS_DB.prepare(
    `SELECT s.id, s.source, s.pos, s.title,
            (SELECT COUNT(*) FROM quiz_questions q WHERE q.set_id = s.id) AS n,
            (SELECT MAX(opened_at) FROM quiz_runs r WHERE r.set_id = s.id) AS last_run
       FROM quiz_sets s WHERE s.course = ? ORDER BY s.source, s.pos`,
  ).bind(course).all();
  return json({ sets: results });
}

// 開始作答前的預覽（不含正解）
async function preview(env, url) {
  const set = await env.CLASS_DB.prepare("SELECT id, course, title FROM quiz_sets WHERE id = ?").bind(url.searchParams.get("set") ?? "").first();
  if (!set) return fail(404, "no-set", "沒有這組題目。");
  const qs = await questions(env, set.id);
  return json({ set, questions: qs.map(pub) });
}

async function open(env, user, body) {
  const set = await env.CLASS_DB.prepare("SELECT id, course, title FROM quiz_sets WHERE id = ?").bind(body?.set ?? "").first();
  if (!set) return fail(404, "no-set", "沒有這組題目。");
  const now = Date.now();
  // 同一門課同時只開一組
  await env.CLASS_DB.prepare("UPDATE quiz_runs SET closes_at = ? WHERE course = ? AND closes_at > ?").bind(now, set.course, now).run();
  const res = await env.CLASS_DB.prepare(
    "INSERT INTO quiz_runs (course, set_id, opened_at, closes_at, opened_by) VALUES (?, ?, ?, ?, ?)",
  ).bind(set.course, set.id, now, now + runMs(body?.minutes), user.email).run();
  await log(env, user.email, "quiz-open", { course: set.course, detail: `#${res.meta.last_row_id} ${set.title}（${runMs(body?.minutes) / 60e3} 分鐘）` });
  return json({ id: res.meta.last_row_id });
}

async function live(env, url) {
  let id = url.searchParams.get("id");
  if (!id) {
    const last = await env.CLASS_DB.prepare("SELECT id FROM quiz_runs WHERE course = ? AND opened_at > ? ORDER BY id DESC LIMIT 1")
      .bind(url.searchParams.get("course"), Date.now() - LIVE_WINDOW).first();
    if (!last) return json({ run: null });
    id = last.id;
  }
  const run = await getRun(env, id);
  if (!run) return fail(404, "no-run", "沒有這次作答。");
  const qs = await questions(env, run.set_id);
  const { results: answers } = await env.CLASS_DB.prepare("SELECT sid, n, choice, num, reason FROM quiz_answers WHERE run = ?").bind(run.id).all();
  const who = await env.CLASS_DB.prepare("SELECT COUNT(DISTINCT sid) AS k FROM quiz_answers WHERE run = ?").bind(run.id).first();
  const total = await env.CLASS_DB.prepare("SELECT COUNT(*) AS k FROM roster WHERE course = ? AND status = 'active'").bind(run.course).first();
  const now = Date.now();
  return json({
    now,
    run: { id: run.id, setId: run.set_id, course: run.course, courseName: run.course_name, title: run.title, openedAt: run.opened_at, closesAt: run.closes_at, open: isOpen(run, now), revealed: Boolean(run.revealed) },
    answered: who.k,
    total: total.k,
    away: (await env.CLASS_DB.prepare("SELECT COUNT(*) AS k FROM quiz_away WHERE run = ?").bind(run.id).first()).k,
    // 公布前不送正解，避免投影畫面提前露出
    questions: qs.map((q) => {
      const mine = answers.filter((a) => a.n === q.n);
      if (q.kind === "num") {
        // 數字題：依 4 位有效數字歸類，列出最常見的答案
        const groups = new Map();
        for (const a of mine) { const k = sig4(a.num); groups.set(k, (groups.get(k) ?? 0) + 1); }
        return {
          ...pub(q), answered: mine.length,
          value: run.revealed ? q.value : null, tol: run.revealed ? q.tol : null,
          correct: run.revealed ? mine.filter((a) => isCorrect(q, a)).length : null,
          top: [...groups].sort((x, y) => y[1] - x[1]).slice(0, 6).map(([v, k]) => ({ v, k, ok: run.revealed ? isCorrect(q, { num: v }) : null })),
        };
      }
      const why = mine.filter((a) => a.reason);
      return {
        ...pub(q), answered: mine.length, answer: run.revealed ? q.answer : null, counts: q.options.map((_, i) => mine.filter((a) => a.choice === i).length),
        reasonCount: why.length,
        // 理由只在結束作答後送出（匿名），作答中不顯示以免互相影響
        reasons: q.reason && !isOpen(run, now) ? why.sort((a, b) => mix(`${run.id}:${a.sid}`) - mix(`${run.id}:${b.sid}`)).slice(0, 80).map((a) => ({ choice: a.choice, text: a.reason })) : null,
      };
    }),
  });
}

async function setState(env, user, body, what) {
  const run = await getRun(env, body?.id);
  if (!run) return fail(404, "no-run", "沒有這次作答。");
  const now = Date.now();
  if (what === "close") await env.CLASS_DB.prepare("UPDATE quiz_runs SET closes_at = MIN(closes_at, ?) WHERE id = ?").bind(now, run.id).run();
  if (what === "reopen") await env.CLASS_DB.prepare("UPDATE quiz_runs SET closes_at = ?, revealed = 0 WHERE id = ?").bind(now + runMs(body?.minutes), run.id).run();
  if (what === "reveal") await env.CLASS_DB.prepare("UPDATE quiz_runs SET closes_at = MIN(closes_at, ?), revealed = 1 WHERE id = ?").bind(now, run.id).run();
  await log(env, user.email, `quiz-${what}`, { course: run.course, detail: `#${run.id} ${run.title}` });
  return json({ ok: true });
}

// 每位同學每次作答的得分（教師後台匯出）
async function exportCsv(env, url) {
  const course = url.searchParams.get("course");
  const { results: runs } = await env.CLASS_DB.prepare(
    `SELECT q.id, q.opened_at, s.title, (SELECT SUM(points) FROM quiz_questions x WHERE x.set_id = q.set_id) AS full
       FROM quiz_runs q JOIN quiz_sets s ON s.id = q.set_id WHERE q.course = ? ORDER BY q.id`,
  ).bind(course).all();
  const { results: roster } = await env.CLASS_DB.prepare("SELECT sid, name, klass FROM roster WHERE course = ? AND status = 'active' ORDER BY sid").bind(course).all();
  const { results: rows } = await env.CLASS_DB.prepare(
    `SELECT a.run, a.sid, a.choice, a.num, x.kind, x.answer, x.value, x.tol, x.points
       FROM quiz_answers a JOIN quiz_runs q ON q.id = a.run JOIN quiz_questions x ON x.set_id = q.set_id AND x.n = a.n
      WHERE q.course = ?`,
  ).bind(course).all();
  const scores = [];
  for (const r of rows) {
    let s = scores.find((x) => x.run === r.run && x.sid === r.sid);
    if (!s) scores.push((s = { run: r.run, sid: r.sid, score: 0 }));
    if (isCorrect(r, r)) s.score += r.points;
  }
  const esc = (v) => (/[",\n]/.test(String(v ?? "")) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ""));
  const day = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(5, 16).replace("T", " ");
  const { results: aw } = await env.CLASS_DB.prepare(
    "SELECT a.sid, SUM(a.leaves) AS leaves, SUM(a.away_ms) AS ms FROM quiz_away a JOIN quiz_runs q ON q.id = a.run WHERE q.course = ? GROUP BY a.sid",
  ).bind(course).all();
  const lines = [["學號", "姓名", "班級", ...runs.map((r) => `${day(r.opened_at)} ${r.title}（滿分 ${r.full}）`), "作答次數", "總分", "作答中離開頁面次數（合計）", "離開秒數（合計）"].map(esc).join(",")];
  for (const s of roster) {
    const mine = runs.map((r) => scores.find((x) => x.run === r.id && x.sid === s.sid)?.score ?? "");
    const done = mine.filter((v) => v !== "");
    const w = aw.find((x) => x.sid === s.sid);
    lines.push([s.sid, s.name, s.klass, ...mine, done.length, done.reduce((a, b) => a + b, 0), w?.leaves ?? 0, Math.round((w?.ms ?? 0) / 1000)].map(esc).join(","));
  }
  return new Response("﻿" + lines.join("\r\n"), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="quiz-${course}.csv"` },
  });
}

// ---------- 學生 ----------

// 修的課中最近 6 小時內的作答：進行中可作答；已公布則顯示對錯
async function current(env, user) {
  const { results } = await env.CLASS_DB.prepare(
    `SELECT q.id FROM quiz_runs q JOIN roster r ON r.course = q.course AND r.sid = ? AND r.status = 'active'
      WHERE q.opened_at > ? ORDER BY q.id DESC`,
  ).bind(user.sid, Date.now() - LIVE_WINDOW).all();
  const now = Date.now();
  const out = [];
  const seen = new Set();
  for (const { id } of results) {
    const run = await getRun(env, id);
    if (seen.has(run.course)) continue; // 每門課只看最近一次
    seen.add(run.course);
    const qs = await questions(env, run.set_id);
    const { results: mine } = await env.CLASS_DB.prepare("SELECT n, choice, num, reason FROM quiz_answers WHERE run = ? AND sid = ?").bind(run.id, user.sid).all();
    const got = (n) => mine.find((m) => m.n === n) ?? null;
    out.push({
      id: run.id, course: run.course, courseName: run.course_name, title: run.title,
      open: isOpen(run, now), revealed: Boolean(run.revealed), closesAt: run.closes_at,
      questions: qs.map((q) => ({
        ...pub(q),
        mine: q.kind === "num" ? got(q.n)?.num ?? null : got(q.n)?.choice ?? null,
        myReason: got(q.n)?.reason ?? null,
        answer: run.revealed ? (q.kind === "num" ? q.value : q.answer) : null,
        ok: run.revealed && got(q.n) ? isCorrect(q, got(q.n)) : null,
      })),
      score: run.revealed ? qs.reduce((s, q) => s + (isCorrect(q, got(q.n)) ? q.points : 0), 0) : null,
      full: qs.reduce((s, q) => s + q.points, 0),
    });
  }
  return json({ now, runs: out });
}

async function answer(env, user, body) {
  const run = await getRun(env, body?.run);
  if (!run) return fail(404, "no-run", "沒有這次作答。");
  const enrolled = await env.CLASS_DB.prepare("SELECT 1 FROM roster WHERE course = ? AND sid = ? AND status = 'active'").bind(run.course, user.sid).first();
  if (!enrolled) return fail(403, "not-enrolled", "你不在這門課的名單中。");
  if (!isOpen(run)) return fail(409, "closed", "作答已結束。");
  const q = await env.CLASS_DB.prepare("SELECT options, kind FROM quiz_questions WHERE set_id = ? AND n = ?").bind(run.set_id, Number(body?.n)).first();
  if (!q) return fail(400, "bad-choice", "選項不正確。");
  let choice = -1, num = null;
  if (q.kind === "num") {
    num = typeof body?.num === "number" ? body.num : Number(String(body?.num ?? "").replace(/,/g, "").trim());
    if (!Number.isFinite(num) || String(body?.num ?? "").trim() === "") return fail(400, "bad-number", "請輸入數字。");
  } else {
    choice = Number(body?.choice);
    if (!(Number.isInteger(choice) && choice >= 0 && choice < JSON.parse(q.options).length)) return fail(400, "bad-choice", "選項不正確。");
  }
  // 理由：有給才更新（沒給就保留原本的）
  const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 300) : null;
  const typing = reason === null ? null : cleanTyping(body?.typing);
  await env.CLASS_DB.prepare(
    `INSERT INTO quiz_answers (run, sid, n, choice, num, at, reason, typing) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(run, sid, n) DO UPDATE SET choice = excluded.choice, num = excluded.num, at = excluded.at,
         reason = COALESCE(excluded.reason, quiz_answers.reason), typing = COALESCE(excluded.typing, quiz_answers.typing)`,
  ).bind(run.id, user.sid, Number(body.n), choice, num, Date.now(), reason, typing).run();
  return json({ ok: true });
}

// 作答期間離開頁面：離開時回報一次（次數 +1），回來時回報離開了多久。
// 只是參考訊號：切去計算機、跳通知、鎖螢幕都會記到；截圖本身偵測不到。
async function away(env, user, body) {
  const run = await getRun(env, body?.run);
  if (!run) return fail(404, "no-run", "沒有這次作答。");
  const enrolled = await env.CLASS_DB.prepare("SELECT 1 FROM roster WHERE course = ? AND sid = ? AND status = 'active'").bind(run.course, user.sid).first();
  if (!enrolled) return fail(403, "not-enrolled", "你不在這門課的名單中。");
  const now = Date.now();
  if (body?.event === "leave") {
    if (!isOpen(run, now)) return json({ ok: true });
    await env.CLASS_DB.prepare(
      "INSERT INTO quiz_away (run, sid, leaves, away_ms, last_at) VALUES (?, ?, 1, 0, ?) ON CONFLICT(run, sid) DO UPDATE SET leaves = leaves + 1, last_at = excluded.last_at",
    ).bind(run.id, user.sid, now).run();
  } else if (body?.event === "back") {
    // 只累加到已有的離開紀錄上；時間不超過這次作答的長度
    const ms = Math.round(Math.min(Math.max(Number(body?.ms) || 0, 0), run.closes_at - run.opened_at));
    await env.CLASS_DB.prepare("UPDATE quiz_away SET away_ms = away_ms + ? WHERE run = ? AND sid = ?").bind(ms, run.id, user.sid).run();
  }
  return json({ ok: true });
}

// 學生填的理由（教師後台匯出，含姓名）
async function reasonsCsv(env, url) {
  const course = url.searchParams.get("course");
  const { results } = await env.CLASS_DB.prepare(
    `SELECT q.opened_at, s.title, a.n, a.sid, r.name, a.choice, x.answer, x.options, a.reason, a.typing
       FROM quiz_answers a JOIN quiz_runs q ON q.id = a.run JOIN quiz_sets s ON s.id = q.set_id
       JOIN quiz_questions x ON x.set_id = q.set_id AND x.n = a.n LEFT JOIN roster r ON r.course = q.course AND r.sid = a.sid
      WHERE q.course = ? AND x.reason = 1 ORDER BY q.id, a.n, a.choice, a.sid`,
  ).bind(course).all();
  const esc = (v) => (/[",\n]/.test(String(v ?? "")) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ""));
  const day = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(5, 16).replace("T", " ");
  const lines = [["時間", "題組", "題號", "學號", "姓名", "選項", "對錯", "理由", "字數", "輸入秒數", "輸入次數", "單次最多輸入字數", "疑似一次貼入"].join(",")];
  for (const r of results) {
    const t = typingInfo(r.reason, r.typing);
    lines.push([day(r.opened_at), r.title, r.n, r.sid, r.name, "ABCDE"[r.choice] ?? "", r.choice === r.answer ? "對" : "錯", r.reason ?? "",
      t?.len ?? "", t?.secs ?? "", t?.n ?? "", t?.max ?? "", t ? (t.flag ? "是" : "") : ""].map(esc).join(","));
  }
  return new Response("\ufeff" + lines.join("\r\n"), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="quiz-reasons-${course}.csv"` },
  });
}

// 教師後台：最近的離開頁面紀錄（依作答分組）
async function awayReport(env, url) {
  const { results } = await env.CLASS_DB.prepare(
    `SELECT q.id AS run, q.opened_at, s.title, a.sid, r.name, a.leaves, a.away_ms,
            (SELECT COUNT(*) FROM quiz_answers x WHERE x.run = a.run AND x.sid = a.sid) AS answered
       FROM quiz_away a JOIN quiz_runs q ON q.id = a.run JOIN quiz_sets s ON s.id = q.set_id
       LEFT JOIN roster r ON r.course = q.course AND r.sid = a.sid
      WHERE q.course = ? ORDER BY q.id DESC, a.away_ms DESC, a.leaves DESC LIMIT 400`,
  ).bind(url.searchParams.get("course")).all();
  // 理由欄疑似一次貼入（或語音輸入）的紀錄
  const { results: ty } = await env.CLASS_DB.prepare(
    `SELECT q.opened_at, s.title, a.sid, r.name, a.reason, a.typing
       FROM quiz_answers a JOIN quiz_runs q ON q.id = a.run JOIN quiz_sets s ON s.id = q.set_id
       LEFT JOIN roster r ON r.course = q.course AND r.sid = a.sid
      WHERE q.course = ? AND a.typing IS NOT NULL AND a.reason <> '' ORDER BY q.id DESC, a.sid LIMIT 600`,
  ).bind(url.searchParams.get("course")).all();
  const bulk = ty.map((r) => ({ opened_at: r.opened_at, title: r.title, sid: r.sid, name: r.name, reason: r.reason, ...typingInfo(r.reason, r.typing) })).filter((r) => r.flag).slice(0, 100);
  return json({ away: results, bulk });
}

// ---------- 路由 ----------

export async function handleQuiz(request, env, url, user, body, path) {
  const method = request.method;
  const staff = user.role === "teacher" || user.role === "classroom";
  if (user.role === "student") {
    if (path === "/quiz/current" && method === "GET") return current(env, user);
    if (path === "/quiz/answer" && method === "POST") return answer(env, user, body);
    if (path === "/quiz/away" && method === "POST") return away(env, user, body);
  }
  if (staff && user.course) {
    // 投影片連結登入的課堂模式只能操作那一門課
    const id = body?.id ?? url.searchParams.get("id");
    const setId = body?.set ?? url.searchParams.get("set");
    const setCourse = setId ? (await env.CLASS_DB.prepare("SELECT course FROM quiz_sets WHERE id = ?").bind(setId).first())?.course : null;
    const course = id ? (await getRun(env, id))?.course : setCourse ?? url.searchParams.get("course");
    if (course && course !== user.course) return fail(403, "other-course", "這台電腦是用另一門課的投影片連結登入的，只能操作那門課。");
  }
  if (staff) {
    if (path === "/quiz/sets" && method === "GET") return sets(env, url);
    if (path === "/quiz/preview" && method === "GET") return preview(env, url);
    if (path === "/quiz/open" && method === "POST") return open(env, user, body);
    if (path === "/quiz/live" && method === "GET") return live(env, url);
    if (path === "/quiz/close" && method === "POST") return setState(env, user, body, "close");
    if (path === "/quiz/reopen" && method === "POST") return setState(env, user, body, "reopen");
    if (path === "/quiz/reveal" && method === "POST") return setState(env, user, body, "reveal");
  }
  if (user.role === "teacher" && path === "/quiz/export.csv" && method === "GET") return exportCsv(env, url);
  if (user.role === "teacher" && path === "/quiz/away" && method === "GET") return awayReport(env, url);
  if (user.role === "teacher" && path === "/quiz/reasons.csv" && method === "GET") return reasonsCsv(env, url);
  return null;
}
