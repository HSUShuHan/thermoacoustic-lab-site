// 快問快答（/api/class/quiz/*）。
// 流程：老師在投影頁選一組題目按「開始作答」→ 學生手機作答（一組通常 3 題，截止前可改）→
// 老師按「結束作答」→「公布答案」，投影顯示各選項人數與正解，學生手機顯示自己的對錯與得分。
// 題目由 Zuvio 題庫 CSV 或例題挖空 JSON 匯入（scripts/class-quiz-import.mjs）；分數＝答對題目的配分加總。
// 題型：mc 選擇題；num 數字填答（例題推導挖空），與標準答案的相對誤差在 tol 內算對。
// 選擇題可加理由欄，不計分；結束作答後投影頁可匿名顯示。模式：1 打字（禁止貼上、記錄輸入過程）、
// 2 手寫或拍照（不能打字，圖片存 quiz_images）；3 打字，另可加手寫或照片（寫式子用）。題目有預設（quiz_questions.reason），老師開題時可改（quiz_runs.reason_mode）。
import { fail, json, log } from "./util.mjs";

const DEFAULT_MINUTES = 5; // 預設作答時間；投影頁可用拉桿或輸入框指定（0.5～60 分鐘），時間到自動截止
const MAX_MINUTES = 60;
const runMs = (v) => {
  const m = Number(v);
  return (Number.isFinite(m) && m > 0 ? Math.min(MAX_MINUTES, Math.max(0.5, m)) : DEFAULT_MINUTES) * 60e3;
};
// 老師試答：老師用自己的帳號在手機上走一遍學生的流程。答案以這個代號存，會出現在投影頁的統計裡；
// 不在名單內，所以不會進成績 CSV。
const TEST_SID = "老師試答";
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
// 理由欄模式：0 沒有、1 打字、2 手寫或拍照。這次作答有指定就用指定的，否則照題目設定；數字題沒有理由欄
const whyMode = (q, run) => (q.kind === "num" ? 0 : run?.reason_mode ?? q.reason ?? 0);
const pub = (q, run) => ({ n: q.n, kind: q.kind, stem: q.stem, options: q.options, points: q.points, unit: q.unit, reason: whyMode(q, run) });
const MAX_STROKES = 600e3; // 手寫筆畫 JSON 的上限（超過就只存圖，另一台裝置看得到但不能接著寫）
const SEEN_MS = 12e3;     // 另一台裝置在這段時間內還開著作答頁，就當作同學還在作答
const BLIP_MS = 2000; // 離開頁面不到 2 秒就回來（重新整理頁面、誤觸）不算離開
const MAX_IMAGE_B64 = 480e3; // 約 360 KB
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
  return JSON.stringify({ t0: int(t.t0, 1e14), n: int(t.n, 1e5), max: int(t.max, 2000), ms: int(t.ms, 36e5), log });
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
  return json({ set, questions: qs.map((q) => pub(q)) });
}

async function open(env, user, body) {
  const set = await env.CLASS_DB.prepare("SELECT id, course, title FROM quiz_sets WHERE id = ?").bind(body?.set ?? "").first();
  if (!set) return fail(404, "no-set", "沒有這組題目。");
  const now = Date.now();
  // 同一門課同時只開一組
  await env.CLASS_DB.prepare("UPDATE quiz_runs SET closes_at = ? WHERE course = ? AND closes_at > ?").bind(now, set.course, now).run();
  const mode = [0, 1, 2, 3].includes(body?.reasonMode) ? body.reasonMode : null; // 理由欄：null＝照題目設定
  const allowEdit = body?.allowEdit === false ? 0 : 1; // 送出後能不能再改；沒給（舊版投影頁）＝可以改
  const res = await env.CLASS_DB.prepare(
    "INSERT INTO quiz_runs (course, set_id, opened_at, closes_at, opened_by, reason_mode, allow_edit, need_submit) VALUES (?, ?, ?, ?, ?, ?, ?, 1)", // need_submit：要按送出才算作答
  ).bind(set.course, set.id, now, now + runMs(body?.minutes), user.email, mode, allowEdit).run();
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
  const { results: allAnswers } = await env.CLASS_DB.prepare("SELECT sid, n, choice, num, reason FROM quiz_answers WHERE run = ?").bind(run.id).all();
  const { results: allImages } = await env.CLASS_DB.prepare("SELECT rowid AS id, sid, n, kind FROM quiz_images WHERE run = ?").bind(run.id).all();
  // 要按「送出答案」才算：統計只看送出過的人；有選但還沒送出的另外算人數
  const { results: subRows } = await env.CLASS_DB.prepare("SELECT sid FROM quiz_submits WHERE run = ?").bind(run.id).all();
  const subs = new Set(subRows.map((x) => x.sid));
  const counted = (x) => !run.need_submit || subs.has(x.sid);
  const answers = allAnswers.filter(counted), images = allImages.filter(counted);
  const who = { k: new Set(answers.map((a) => a.sid)).size };
  const pending = run.need_submit ? new Set(allAnswers.filter((a) => !subs.has(a.sid)).map((a) => a.sid)).size : 0;
  const total = await env.CLASS_DB.prepare("SELECT COUNT(*) AS k FROM roster WHERE course = ? AND status = 'active'").bind(run.course).first();
  const now = Date.now();
  return json({
    now,
    run: { id: run.id, setId: run.set_id, course: run.course, courseName: run.course_name, title: run.title, openedAt: run.opened_at, closesAt: run.closes_at, open: isOpen(run, now), revealed: Boolean(run.revealed), reasonMode: run.reason_mode ?? null, allowEdit: Boolean(run.allow_edit) },
    answered: run.need_submit ? subs.size : who.k,
    submitted: subs.size, pending, needSubmit: Boolean(run.need_submit),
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
          ...pub(q, run), answered: mine.length,
          value: run.revealed ? q.value : null, tol: run.revealed ? q.tol : null,
          correct: run.revealed ? mine.filter((a) => isCorrect(q, a)).length : null,
          top: [...groups].sort((x, y) => y[1] - x[1]).slice(0, 6).map(([v, k]) => ({ v, k, ok: run.revealed ? isCorrect(q, { num: v }) : null })),
        };
      }
      // 理由：打字的文字＋手寫／照片（img 是圖片編號，不含學號）
      const why = [
        ...mine.filter((a) => a.reason).map((a) => ({ sid: a.sid, choice: a.choice, text: a.reason })),
        ...images.filter((g) => g.n === q.n).map((g) => ({ sid: g.sid, choice: mine.find((a) => a.sid === g.sid)?.choice ?? null, img: g.id, kind: g.kind })),
      ];
      return {
        ...pub(q, run), answered: mine.length, answer: run.revealed ? q.answer : null, counts: q.options.map((_, i) => mine.filter((a) => a.choice === i).length),
        reasonCount: new Set(why.map((w) => w.sid)).size,
        // 理由（匿名）作答中也送給投影頁，老師按「顯示理由」才會出現在畫面上（user 2026-12-09：上課要即時看）
        reasons: whyMode(q, run) ? why.sort((a, b) => mix(`${run.id}:${a.sid}`) - mix(`${run.id}:${b.sid}`)).slice(0, 80).map(({ sid, ...w }) => w) : null,
      };
    }),
  });
}

async function setState(env, user, body, what) {
  const run = await getRun(env, body?.id);
  if (!run) return fail(404, "no-run", "沒有這次作答。");
  const now = Date.now();
  if (what === "close") await env.CLASS_DB.prepare("UPDATE quiz_runs SET closes_at = MIN(closes_at, ?) WHERE id = ?").bind(now, run.id).run();
  if (what === "reopen") {
    // 重新開放＝新的一輪：之前送出過的仍算已作答，但鎖定解除（round_at 之後再按送出才會再鎖），大家都能再改一次
    await env.CLASS_DB.prepare("UPDATE quiz_runs SET closes_at = ?, revealed = 0, round_at = ? WHERE id = ?").bind(now + runMs(body?.minutes), now, run.id).run();
  }
  if (what === "edit") await env.CLASS_DB.prepare("UPDATE quiz_runs SET allow_edit = ? WHERE id = ?").bind(body?.allow ? 1 : 0, run.id).run();
  if (what === "reveal") await env.CLASS_DB.prepare("UPDATE quiz_runs SET closes_at = MIN(closes_at, ?), revealed = 1 WHERE id = ?").bind(now, run.id).run();
  await log(env, user.email, `quiz-${what}`, { course: run.course, detail: `#${run.id} ${run.title}${what === "edit" ? (body?.allow ? "（可多次更改）" : "（送出後鎖定）") : ""}` });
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
      WHERE q.course = ? AND (q.need_submit = 0 OR EXISTS (SELECT 1 FROM quiz_submits u WHERE u.run = a.run AND u.sid = a.sid))`, // 要按送出才算的場次，沒送出的不計分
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
  const since = Date.now() - LIVE_WINDOW;
  // 作答頁在前景時每 3 秒會來問一次：順便記下這台裝置還開著（最多每 8 秒寫一次），給「另一台裝置還在作答」的判斷用
  if (user.tokenHash) await env.CLASS_DB.prepare("UPDATE sessions SET quiz_seen_at = ? WHERE token_hash = ? AND COALESCE(quiz_seen_at, 0) < ?").bind(Date.now(), user.tokenHash, Date.now() - 8000).run();
  const { results } = user.tester
    ? await env.CLASS_DB.prepare("SELECT id FROM quiz_runs WHERE opened_at > ? ORDER BY id DESC").bind(since).all()
    : await env.CLASS_DB.prepare(
      `SELECT q.id FROM quiz_runs q JOIN roster r ON r.course = q.course AND r.sid = ? AND r.status = 'active'
        WHERE q.opened_at > ? ORDER BY q.id DESC`,
    ).bind(user.sid, since).all();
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
    const { results: imgs } = await env.CLASS_DB.prepare("SELECT n, kind, at FROM quiz_images WHERE run = ? AND sid = ?").bind(run.id, user.sid).all();
    const aw = await env.CLASS_DB.prepare("SELECT leaves, away_ms, log FROM quiz_away WHERE run = ? AND sid = ?").bind(run.id, user.sid).first();
    const sub = await env.CLASS_DB.prepare("SELECT at FROM quiz_submits WHERE run = ? AND sid = ?").bind(run.id, user.sid).first();
    const submitted = Boolean(sub), counts = !run.need_submit || submitted;   // counts：這次作答算不算數（要按過送出）
    let awLog = [];
    try { awLog = JSON.parse(aw?.log ?? "[]"); } catch {}
    out.push({
      id: run.id, course: run.course, courseName: run.course_name, title: run.title,
      open: isOpen(run, now), revealed: Boolean(run.revealed), closesAt: run.closes_at,
      allowEdit: Boolean(run.allow_edit), submitted, needSubmit: Boolean(run.need_submit), counts,
      locked: Boolean(sub && sub.at >= (run.round_at ?? 0)) && !run.allow_edit, // locked：這一輪已按送出且老師沒開放更改
      away: aw ? { leaves: aw.leaves, ms: aw.away_ms, log: awLog } : null, // 自己的離開頁面紀錄（學生也看得到）
      questions: qs.map((q) => ({
        ...pub(q, run),
        mine: q.kind === "num" ? got(q.n)?.num ?? null : got(q.n)?.choice ?? null,
        myReason: got(q.n)?.reason ?? null,
        myImage: imgs.find((g) => g.n === q.n)?.at ?? null,
        myImageKind: imgs.find((g) => g.n === q.n)?.kind ?? null,
        answer: run.revealed ? (q.kind === "num" ? q.value : q.answer) : null,
        ok: run.revealed && got(q.n) ? isCorrect(q, got(q.n)) : null,
      })),
      score: run.revealed ? (counts ? qs.reduce((s, q) => s + (isCorrect(q, got(q.n)) ? q.points : 0), 0) : 0) : null,
      full: qs.reduce((s, q) => s + q.points, 0),
    });
  }
  return json({ now, runs: out });
}

async function answer(env, user, body) {
  const run = await getRun(env, body?.run);
  if (!run) return fail(404, "no-run", "沒有這次作答。");
  const enrolled = await env.CLASS_DB.prepare("SELECT 1 FROM roster WHERE course = ? AND sid = ? AND status = 'active'").bind(run.course, user.sid).first();
  if (!enrolled && !user.tester) return fail(403, "not-enrolled", "你不在這門課的名單中。");
  if (!isOpen(run)) return fail(409, "closed", "作答已結束。");
  if (await isLocked(env, run, user.sid)) return fail(409, "locked", "你已經送出答案，不能再改。");
  const q = await env.CLASS_DB.prepare("SELECT options, kind, reason FROM quiz_questions WHERE set_id = ? AND n = ?").bind(run.set_id, Number(body?.n)).first();
  if (!q) return fail(400, "bad-choice", "選項不正確。");
  // 舊版作答頁（還開著沒重新整理的分頁）不會另外回報「送出」：它送來的答案直接算已送出，維持它原本「有選就算」的行為
  if (run.need_submit && !body?.v) await env.CLASS_DB.prepare("INSERT OR IGNORE INTO quiz_submits (run, sid, at) VALUES (?, ?, ?)").bind(run.id, user.sid, Date.now()).run();
  if (body?.reasonOnly) {
    // 只存理由（打字中的自動儲存）：不動選項，免得蓋掉同一個人在另一台裝置剛改的答案
    if (whyMode(q, run) !== 1 && whyMode(q, run) !== 3) return json({ ok: true });
    const text = typeof body?.reason === "string" ? body.reason.trim().slice(0, 300) : "";
    const res = await env.CLASS_DB.prepare("UPDATE quiz_answers SET reason = ?, typing = COALESCE(?, typing) WHERE run = ? AND sid = ? AND n = ?").bind(text, cleanTyping(body?.typing), run.id, user.sid, Number(body.n)).run();
    return res.meta.changes ? json({ ok: true }) : fail(409, "no-answer", "請先選答案。");
  }
  let choice = -1, num = null;
  if (q.kind === "num") {
    num = typeof body?.num === "number" ? body.num : Number(String(body?.num ?? "").replace(/,/g, "").trim());
    if (!Number.isFinite(num) || String(body?.num ?? "").trim() === "") return fail(400, "bad-number", "請輸入數字。");
  } else {
    choice = Number(body?.choice);
    if (!(Number.isInteger(choice) && choice >= 0 && choice < JSON.parse(q.options).length)) return fail(400, "bad-choice", "選項不正確。");
  }
  // 理由：有給才更新（沒給就保留原本的）
  const reason = [1, 3].includes(whyMode(q, run)) && typeof body?.reason === "string" ? body.reason.trim().slice(0, 300) : null; // 純手寫模式（2）不收打字
  const typing = reason === null ? null : cleanTyping(body?.typing);
  await env.CLASS_DB.prepare(
    `INSERT INTO quiz_answers (run, sid, n, choice, num, at, reason, typing) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(run, sid, n) DO UPDATE SET choice = excluded.choice, num = excluded.num, at = excluded.at,
         reason = COALESCE(excluded.reason, quiz_answers.reason), typing = COALESCE(excluded.typing, quiz_answers.typing)`,
  ).bind(run.id, user.sid, Number(body.n), choice, num, Date.now(), reason, typing).run();
  return json({ ok: true });
}

// 這位同學是否已鎖定：老師沒開「可多次更改答案」而且他按過「送出答案」
async function isLocked(env, run, sid) {
  if (run.allow_edit) return false;
  return Boolean(await env.CLASS_DB.prepare("SELECT 1 FROM quiz_submits WHERE run = ? AND sid = ? AND at >= ?").bind(run.id, sid, run.round_at ?? 0).first());
}

// 學生按「送出答案」：記下送出時間（不能多次更改的場次，之後就鎖定）
async function submit(env, user, body) {
  const run = await getRun(env, body?.run);
  if (!run) return fail(404, "no-run", "沒有這次作答。");
  const enrolled = await env.CLASS_DB.prepare("SELECT 1 FROM roster WHERE course = ? AND sid = ? AND status = 'active'").bind(run.course, user.sid).first();
  if (!enrolled && !user.tester) return fail(403, "not-enrolled", "你不在這門課的名單中。");
  if (!isOpen(run)) return fail(409, "closed", "作答已結束。");
  await env.CLASS_DB.prepare("INSERT INTO quiz_submits (run, sid, at) VALUES (?, ?, ?) ON CONFLICT(run, sid) DO UPDATE SET at = excluded.at").bind(run.id, user.sid, Date.now()).run();
  return json({ ok: true, locked: !run.allow_edit });
}

// 手寫或拍照的理由：上傳（data 為 data URL；null＝刪除）
async function saveImage(env, user, body) {
  const run = await getRun(env, body?.run);
  if (!run) return fail(404, "no-run", "沒有這次作答。");
  const enrolled = await env.CLASS_DB.prepare("SELECT 1 FROM roster WHERE course = ? AND sid = ? AND status = 'active'").bind(run.course, user.sid).first();
  if (!enrolled && !user.tester) return fail(403, "not-enrolled", "你不在這門課的名單中。");
  if (!isOpen(run)) return fail(409, "closed", "作答已結束。");
  if (await isLocked(env, run, user.sid)) return fail(409, "locked", "你已經送出答案，不能再改。");
  const n = Number(body?.n);
  const q = await env.CLASS_DB.prepare("SELECT kind, reason FROM quiz_questions WHERE set_id = ? AND n = ?").bind(run.set_id, n).first();
  if (!q || ![2, 3].includes(whyMode(q, run))) return fail(400, "no-image", "這題不收手寫或照片。");
  if (body?.data === null) {
    await env.CLASS_DB.prepare("DELETE FROM quiz_images WHERE run = ? AND sid = ? AND n = ?").bind(run.id, user.sid, n).run();
    return json({ ok: true, at: null });
  }
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(typeof body?.data === "string" ? body.data : "");
  if (!m) return fail(400, "bad-image", "圖片格式不正確。");
  if (m[2].length > MAX_IMAGE_B64) return fail(413, "too-big", "圖片太大，請重拍或重寫。");
  const now = Date.now();
  // 手寫的筆畫一起存，另一台裝置（同一個人）才能接著寫
  let strokes = null;
  if (body?.kind !== "photo" && Array.isArray(body?.strokes) && body.strokes.every((x) => Array.isArray(x?.pts))) {
    strokes = JSON.stringify(body.strokes);
    if (strokes.length > MAX_STROKES) strokes = null;
  }
  await env.CLASS_DB.prepare(
    `INSERT INTO quiz_images (run, sid, n, kind, mime, data, at, strokes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(run, sid, n) DO UPDATE SET kind = excluded.kind, mime = excluded.mime, data = excluded.data, at = excluded.at, strokes = excluded.strokes`,
  ).bind(run.id, user.sid, n, body?.kind === "photo" ? "photo" : "draw", m[1], m[2], now, strokes).run();
  return json({ ok: true, at: now });
}

// 自己某一題的手寫筆畫（另一台裝置寫的，拿來接著寫）
async function getStrokes(env, who, url) {
  const row = await env.CLASS_DB.prepare("SELECT at, kind, strokes FROM quiz_images WHERE run = ? AND sid = ? AND n = ?").bind(Number(url.searchParams.get("run")), who.sid, Number(url.searchParams.get("n"))).first();
  let strokes = null;
  try { strokes = row?.strokes ? JSON.parse(row.strokes) : null; } catch {}
  return json({ at: row?.at ?? null, kind: row?.kind ?? null, strokes });
}

// 讀圖片：學生只能看自己的（run＋n）；老師與教室電腦用圖片編號（img）
async function getImage(env, user, url, who) {
  const staff = user.role === "teacher" || user.role === "classroom";
  const row = staff && url.searchParams.get("img")
    ? await env.CLASS_DB.prepare("SELECT i.mime, i.data, q.course FROM quiz_images i JOIN quiz_runs q ON q.id = i.run WHERE i.rowid = ?").bind(Number(url.searchParams.get("img"))).first()
    : who
      ? await env.CLASS_DB.prepare("SELECT mime, data FROM quiz_images WHERE run = ? AND sid = ? AND n = ?").bind(Number(url.searchParams.get("run")), who.sid, Number(url.searchParams.get("n"))).first()
      : null;
  if (!row || (user.course && row.course !== user.course)) return fail(404, "no-image", "沒有這張圖。");
  const bin = atob(row.data);
  return new Response(Uint8Array.from(bin, (c) => c.charCodeAt(0)), { headers: { "content-type": row.mime, "cache-control": "private, max-age=600" } });
}

// 教師後台：最近的手寫／照片理由（含姓名）
async function imageList(env, url) {
  const { results } = await env.CLASS_DB.prepare(
    `SELECT i.rowid AS id, q.opened_at, s.title, i.n, i.sid, r.name, i.kind, a.choice, x.answer
       FROM quiz_images i JOIN quiz_runs q ON q.id = i.run JOIN quiz_sets s ON s.id = q.set_id
       JOIN quiz_questions x ON x.set_id = q.set_id AND x.n = i.n
       LEFT JOIN quiz_answers a ON a.run = i.run AND a.sid = i.sid AND a.n = i.n
       LEFT JOIN roster r ON r.course = q.course AND r.sid = i.sid
      WHERE q.course = ? AND (q.need_submit = 0 OR EXISTS (SELECT 1 FROM quiz_submits u WHERE u.run = i.run AND u.sid = i.sid)) ORDER BY q.id DESC, i.n, i.sid LIMIT 120`,
  ).bind(url.searchParams.get("course")).all();
  return json({ images: results });
}

// 作答期間離開頁面：離開時回報一次（次數 +1），回來時回報離開了多久。
// 只是參考訊號：切去計算機、跳通知、鎖螢幕都會記到；截圖本身偵測不到。
async function away(env, user, body) {
  const run = await getRun(env, body?.run);
  if (!run) return fail(404, "no-run", "沒有這次作答。");
  const enrolled = await env.CLASS_DB.prepare("SELECT 1 FROM roster WHERE course = ? AND sid = ? AND status = 'active'").bind(run.course, user.sid).first();
  if (!enrolled && !user.tester) return fail(403, "not-enrolled", "你不在這門課的名單中。");
  const now = Date.now();
  // log：每次離開的 [離開時間, 回來時間]，供時間軸使用。
  const lid = Number(body?.at) || null;   // 這一次離開的編號（作答頁用離開的時間當編號），回來時用它配對
  // 同一個人的離開、回來可能幾乎同時送到；每次都「讀出來 → 改 → 只有 log 沒被別人改過才寫回」，不然重來，避免互相蓋掉。
  for (let tries = 0; tries < 5; tries++) {
    const row = await env.CLASS_DB.prepare("SELECT log FROM quiz_away WHERE run = ? AND sid = ?").bind(run.id, user.sid).first();
    const old = row ? row.log : null;
    let lg = [];
    try { lg = JSON.parse(old ?? "[]"); } catch {}
    let res;
    if (body?.event === "leave") {
      if (!isOpen(run, now)) return json({ ok: true });
      // 同一個人的另一台裝置（手機＋平板）還開著作答頁：只是換一台寫，不算離開
      if (tries === 0 && user.tokenHash && await env.CLASS_DB.prepare("SELECT 1 FROM sessions WHERE email = ? AND token_hash <> ? AND quiz_seen_at > ?").bind(user.email, user.tokenHash, now - SEEN_MS).first()) return json({ ok: true, other: true });
      if (lg.length < 200) lg.push(lid ? [now, null, lid] : [now, null]);
      res = row
        ? await env.CLASS_DB.prepare("UPDATE quiz_away SET leaves = leaves + 1, last_at = ?, log = ? WHERE run = ? AND sid = ? AND log IS ?").bind(now, JSON.stringify(lg), run.id, user.sid, old).run()
        : await env.CLASS_DB.prepare("INSERT OR IGNORE INTO quiz_away (run, sid, leaves, away_ms, last_at, log) VALUES (?, ?, 1, 0, ?, ?)").bind(run.id, user.sid, now, JSON.stringify(lg)).run();
    } else if (body?.event === "back") {
      if (!row) return json({ ok: true });
      // 只累加到已有的離開紀錄上；時間不超過這次作答的長度
      const ms = Math.round(Math.min(Math.max(Number(body?.ms) || 0, 0), run.closes_at - run.opened_at));
      // 找到對應的那一次離開（新版作答頁會帶編號；沒有記到離開的，例如另一台裝置還開著，就不處理）
      const k = lid ? lg.findLastIndex((e) => e[2] === lid) : lg.findLastIndex((e) => e[1] === null);
      if (k < 0) return json({ ok: true });
      if (ms < BLIP_MS) {
        // 一下子就回來（重新整理頁面、誤觸）：不算離開，把剛剛那一筆拿掉
        lg.splice(k, 1);
        res = await env.CLASS_DB.prepare("UPDATE quiz_away SET leaves = MAX(0, leaves - 1), log = ? WHERE run = ? AND sid = ? AND log IS ?").bind(JSON.stringify(lg), run.id, user.sid, old).run();
      } else {
        lg[k][1] = lg[k][0] + ms;
        res = await env.CLASS_DB.prepare("UPDATE quiz_away SET away_ms = away_ms + ?, log = ? WHERE run = ? AND sid = ? AND log IS ?").bind(ms, JSON.stringify(lg), run.id, user.sid, old).run();
      }
    } else break;
    if (res.meta.changes) break;
  }
  return json({ ok: true });
}

// 學生填的理由（教師後台匯出，含姓名）
async function reasonsCsv(env, url) {
  const course = url.searchParams.get("course");
  const { results } = await env.CLASS_DB.prepare(
    `SELECT q.opened_at, s.title, a.n, a.sid, r.name, a.choice, x.answer, x.options, a.reason, a.typing, i.kind AS image
       FROM quiz_answers a JOIN quiz_runs q ON q.id = a.run JOIN quiz_sets s ON s.id = q.set_id
       JOIN quiz_questions x ON x.set_id = q.set_id AND x.n = a.n LEFT JOIN roster r ON r.course = q.course AND r.sid = a.sid
       LEFT JOIN quiz_images i ON i.run = a.run AND i.sid = a.sid AND i.n = a.n
      WHERE q.course = ? AND x.kind <> 'num' AND COALESCE(q.reason_mode, x.reason) > 0 AND (q.need_submit = 0 OR EXISTS (SELECT 1 FROM quiz_submits u WHERE u.run = a.run AND u.sid = a.sid)) ORDER BY q.id, a.n, a.choice, a.sid`,
  ).bind(course).all();
  const esc = (v) => (/[",\n]/.test(String(v ?? "")) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ""));
  const day = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(5, 16).replace("T", " ");
  const lines = [["時間", "題組", "題號", "學號", "姓名", "選項", "對錯", "理由", "字數", "輸入秒數", "輸入次數", "單次最多輸入字數", "疑似一次貼入", "手寫或照片"].join(",")];
  for (const r of results) {
    const t = typingInfo(r.reason, r.typing);
    lines.push([day(r.opened_at), r.title, r.n, r.sid, r.name, "ABCDE"[r.choice] ?? "", r.choice === r.answer ? "對" : "錯", r.reason ?? "",
      t?.len ?? "", t?.secs ?? "", t?.n ?? "", t?.max ?? "", t ? (t.flag ? "是" : "") : "", { draw: "手寫", photo: "照片" }[r.image] ?? ""].map(esc).join(","));
  }
  return new Response("\ufeff" + lines.join("\r\n"), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="quiz-reasons-${course}.csv"` },
  });
}

// 教師後台：最近的離開頁面紀錄（依作答分組）
async function awayReport(env, url) {
  const { results } = await env.CLASS_DB.prepare(
    `SELECT q.id AS run, q.opened_at, q.closes_at, s.title, a.sid, r.name, a.leaves, a.away_ms, a.log,
            (SELECT COUNT(*) FROM quiz_answers x WHERE x.run = a.run AND x.sid = a.sid) AS answered
       FROM quiz_away a JOIN quiz_runs q ON q.id = a.run JOIN quiz_sets s ON s.id = q.set_id
       LEFT JOIN roster r ON r.course = q.course AND r.sid = a.sid
      WHERE q.course = ? ORDER BY q.id DESC, a.away_ms DESC, a.leaves DESC LIMIT 400`,
  ).bind(url.searchParams.get("course")).all();
  // 重新開放過的場次：記下每次重新開放的時間，後台才能分輪顯示（次數是整場累計的）
  const { results: re } = await env.CLASS_DB.prepare("SELECT at, detail FROM events WHERE action = 'quiz-reopen' AND course = ? ORDER BY at").bind(url.searchParams.get("course")).all();
  const reopens = new Map();
  for (const e of re) { const id = Number(/^#(\d+)/.exec(e.detail ?? "")?.[1]); if (id) reopens.set(id, [...(reopens.get(id) ?? []), e.at]); }
  for (const r of results) r.reopens = reopens.get(r.run) ?? [];
  // 時間軸：離開／回來的時間，加上這位同學各題最後作答的時間與一次貼入的時間
  const ids = [...new Set(results.map((r) => r.run))].slice(0, 30);
  const { results: ans } = ids.length
    ? await env.CLASS_DB.prepare(`SELECT run, sid, n, choice, num, at, reason, typing FROM quiz_answers WHERE run IN (${ids.map(() => "?").join(",")})`).bind(...ids).all()
    : { results: [] };
  for (const r of results) {
    try { r.log = JSON.parse(r.log ?? "[]"); } catch { r.log = []; }
    r.answers = ans.filter((a) => a.run === r.run && a.sid === r.sid).map((a) => {
      const t = typingInfo(a.reason, a.typing);
      let bulkAt = null;
      if (t?.flag) {
        try {
          const ty = JSON.parse(a.typing);
          let prev = 0, best = null, jump = 0;
          for (const [ms, len] of ty.log ?? []) { if (len - prev > jump) { jump = len - prev; best = ms; } prev = len; }
          if (ty.t0 && best !== null) bulkAt = ty.t0 + best;
        } catch {}
      }
      return { n: a.n, at: a.at, label: a.choice >= 0 ? "ABCDE"[a.choice] : String(a.num), bulk: t?.flag ? t.max : null, bulkAt };
    });
  }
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
  // 作答者：學生本人，或老師試答（用代號）
  const who = user.role === "student" ? user : user.role === "teacher" ? { ...user, sid: TEST_SID, tester: true } : null;
  if (who) {
    if (path === "/quiz/current" && method === "GET") return current(env, who);
    if (path === "/quiz/answer" && method === "POST") return answer(env, who, body);
    if (path === "/quiz/away" && method === "POST") return away(env, who, body);
    if (path === "/quiz/image" && method === "POST") return saveImage(env, who, body);
    if (path === "/quiz/submit" && method === "POST") return submit(env, who, body);
    if (path === "/quiz/strokes" && method === "GET") return getStrokes(env, who, url);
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
    if (path === "/quiz/edit" && method === "POST") return setState(env, user, body, "edit");
  }
  if (user.role === "teacher" && path === "/quiz/export.csv" && method === "GET") return exportCsv(env, url);
  if (user.role === "teacher" && path === "/quiz/away" && method === "GET") return awayReport(env, url);
  if (user.role === "teacher" && path === "/quiz/reasons.csv" && method === "GET") return reasonsCsv(env, url);
  if (user.role === "teacher" && path === "/quiz/images" && method === "GET") return imageList(env, url);
  if (path === "/quiz/image" && method === "GET") return getImage(env, user, url, who);
  return null;
}
