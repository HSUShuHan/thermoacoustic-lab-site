// 任務總覽：老師在清單頁看每位學生被交辦的任務做到哪一步、現在等誰。路由由 feedback.mjs 的 handleLabApi 轉進來，
// 只有管理 token（老師的清單頁、助理的 scripts/lab-tasks.mjs）能用，學生 token 得到的回應和沒有這個功能一樣。
// 任務與步驟存 D1（CLASS_DB）的 lab_tasks、lab_task_steps，schema 見 migrations/0022；學生姓名只在 D1 裡，不進 repo。
// 「現在等誰」從回饋區算出來：任務的 pages 就是 lab_feedback.page 的頁面代號。
import { fail, json } from "../class/util.mjs";

const TASK_STATUS = ["active", "paused", "done"];
const STEP_STATUS = ["todo", "doing", "done", "skipped"];
const MAX_PAGES = 40;
const MAX_STEPS = 80;
const PAGE_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;                           // 和 feedback.mjs 的頁面代號同一個規則
const LINK_RE = /^[a-z0-9][a-z0-9-]{0,79}(#[A-Za-z0-9_-]{1,80})?$/;    // 頁面代號，可帶 #錨點

const clip = (v, n) => String(v ?? "").trim().slice(0, n);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v;
const pagesOf = (row) => {
  try { const p = JSON.parse(row?.pages ?? "[]"); return Array.isArray(p) ? p : []; } catch { return []; }
};
const bodyOf = async (request) => {
  const b = await request.json().catch(() => null);
  return b && typeof b === "object" && !Array.isArray(b) ? b : null;
};

// 任務的欄位：只檢查有帶的。回傳 { set }（欄位名對值）或 { error }
function taskFields(b) {
  const set = {};
  if (b.title !== undefined) {
    set.title = clip(b.title, 200);
    if (!set.title) return { error: fail(400, "bad_title", "任務要有名稱。") };
  }
  if (b.students !== undefined) set.students = clip(b.students, 200);
  if (b.pages !== undefined) {
    if (!Array.isArray(b.pages) || b.pages.length > MAX_PAGES || !b.pages.every((p) => typeof p === "string" && PAGE_RE.test(p))) {
      return { error: fail(400, "bad_pages", "頁面代號要一個一個列出來，只能用小寫英數與連字號。") };
    }
    set.pages = JSON.stringify([...new Set(b.pages)]);
  }
  if (b.due !== undefined) {
    set.due = b.due === null || b.due === "" ? null : String(b.due);
    if (set.due !== null && !isDate(set.due)) return { error: fail(400, "bad_due", "期限的格式是 YYYY-MM-DD。") };
  }
  if (b.note !== undefined) set.note = clip(b.note, 2000);
  if (b.status !== undefined) {
    if (!TASK_STATUS.includes(b.status)) return { error: fail(400, "bad_status", "任務的狀態不對。") };
    set.status = b.status;
  }
  if (b.sort !== undefined) {
    if (!Number.isInteger(b.sort)) return { error: fail(400, "bad_sort", "順序要是整數。") };
    set.sort = b.sort;
  }
  return { set };
}

// 步驟的欄位：同上
function stepFields(b) {
  const set = {};
  if (b.title !== undefined) {
    set.title = clip(b.title, 300);
    if (!set.title) return { error: fail(400, "bad_title", "步驟要有名稱。") };
  }
  if (b.status !== undefined) {
    if (!STEP_STATUS.includes(b.status)) return { error: fail(400, "bad_status", "步驟的狀態不對。") };
    set.status = b.status;
  }
  if (b.note !== undefined) set.note = clip(b.note, 1000);
  if (b.link !== undefined) {
    set.link = clip(b.link, 170);
    if (set.link && !LINK_RE.test(set.link)) return { error: fail(400, "bad_link", "連結要寫頁面代號，可以加 #錨點，例如 rms-ringdown#f23。") };
  }
  if (b.seq !== undefined) {
    if (!Number.isInteger(b.seq)) return { error: fail(400, "bad_seq", "步驟的順序要是整數。") };
    set.seq = b.seq;
  }
  return { set };
}

// 「現在等誰」：這個任務的頁面裡，有一串是 open 而且最後一則是學生寫的（沒有任何回覆也算；
// 和 scripts/lab-feedback-watch.mjs 的「待回」同一個定義）就是等助理或老師回覆；
// 不然，任務進行中而且還有沒做完的步驟，就是等學生。
function activityOf(task, steps, threads) {
  const pages = pagesOf(task);
  const mine = threads.filter((t) => pages.includes(t.page));
  let lastAt = null, lastThread = null, reply = false;
  for (const t of mine) {
    const at = Math.max(t.created_at, t.last_reply_at ?? 0);
    if (lastAt === null || at > lastAt) { lastAt = at; lastThread = t.id; }
    if (t.status === "open" && (t.last_author ?? "student") === "student") reply = true;
  }
  const left = steps.some((s) => s.status === "todo" || s.status === "doing");
  return {
    threads: mine.length, open: mine.filter((t) => t.status === "open").length,
    waiting: reply ? "reply" : task.status === "active" && left ? "student" : "none",
    lastAt, lastThread,
  };
}

export async function listTasks(env) {
  const db = env.CLASS_DB;
  const tasks = (await db.prepare("SELECT * FROM lab_tasks ORDER BY sort, id").all()).results;
  const steps = (await db.prepare("SELECT * FROM lab_task_steps ORDER BY task_id, seq, id").all()).results;
  // 所有任務用到的頁面一次查完：每一串的狀態、最後一則是誰寫的、最後一則的時間
  const pages = [...new Set(tasks.flatMap(pagesOf))];
  const threads = pages.length ? (await db.prepare(
    `SELECT f.id, f.page, f.status, f.created_at,
            (SELECT r.author FROM lab_feedback_replies r WHERE r.feedback_id = f.id ORDER BY r.created_at DESC, r.id DESC LIMIT 1) AS last_author,
            (SELECT MAX(r.created_at) FROM lab_feedback_replies r WHERE r.feedback_id = f.id) AS last_reply_at
     FROM lab_feedback f WHERE f.page IN (SELECT value FROM json_each(?))`,
  ).bind(JSON.stringify(pages)).all()).results : [];
  return json({
    tasks: tasks.map((t) => {
      const mine = steps.filter((s) => s.task_id === t.id);
      return {
        id: t.id, title: t.title, students: t.students, pages: pagesOf(t), due: t.due, note: t.note, status: t.status, sort: t.sort,
        createdAt: t.created_at, updatedAt: t.updated_at,
        steps: mine.map((s) => ({ id: s.id, seq: s.seq, title: s.title, status: s.status, note: s.note, link: s.link, updatedAt: s.updated_at })),
        activity: activityOf(t, mine, threads),
      };
    }),
    now: Date.now(),
  });
}

// 新增或修改任務：帶 id 是修改（只改有帶的欄位）；不帶 id 是新增，可以一起帶 steps。
export async function saveTask(request, env) {
  const b = await bodyOf(request);
  if (!b) return fail(400, "bad_task", "內容讀不到，請再送一次。");
  const { set, error } = taskFields(b);
  if (error) return error;
  const db = env.CLASS_DB, now = Date.now();
  if (b.id !== undefined) {
    const id = Number(b.id), cols = Object.keys(set);
    if (!Number.isInteger(id)) return fail(400, "bad_id", "任務的編號不對。");
    if (b.steps !== undefined) return fail(400, "bad_task", "步驟只能在新增任務時一起帶；之後請一步一步改。");
    if (!cols.length) return fail(400, "empty", "沒有要改的欄位。");
    const r = await db.prepare(`UPDATE lab_tasks SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ?`)
      .bind(...cols.map((c) => set[c]), now, id).run();
    if (!r.meta.changes) return fail(404, "not_found", "找不到這個任務。");
    return json({ ok: true, id });
  }
  if (!set.title) return fail(400, "bad_title", "任務要有名稱。");
  const list = b.steps ?? [];
  if (!Array.isArray(list) || list.length > MAX_STEPS) return fail(400, "bad_steps", `步驟要是陣列，最多 ${MAX_STEPS} 步。`);
  const steps = [];
  for (const [i, s] of list.entries()) {
    const got = s && typeof s === "object" ? stepFields(s) : { error: fail(400, "bad_steps", `第 ${i + 1} 步讀不到。`) };
    if (got.error) return got.error;
    if (!got.set.title) return fail(400, "bad_title", `第 ${i + 1} 步沒有名稱。`);
    steps.push({ seq: i + 1, status: "todo", note: "", link: "", ...got.set });
  }
  const ins = await db.prepare(
    "INSERT INTO lab_tasks (title, students, pages, due, note, status, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).bind(set.title, set.students ?? "", set.pages ?? "[]", set.due ?? null, set.note ?? "", set.status ?? "active", set.sort ?? 0, now, now).run();
  const id = ins.meta.last_row_id;
  if (steps.length) {
    await db.batch(steps.map((s) => db.prepare(
      "INSERT INTO lab_task_steps (task_id, seq, title, status, note, link, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).bind(id, s.seq, s.title, s.status, s.note, s.link, now)));
  }
  return json({ ok: true, id, steps: steps.length });
}

// 新增或修改一個步驟：帶 id 是修改；不帶 id 要有 task_id 與 title，沒給 seq 就排在最後。
// 兩種都會把任務的 updated_at 一起更新。
export async function saveStep(request, env) {
  const b = await bodyOf(request);
  if (!b) return fail(400, "bad_step", "內容讀不到，請再送一次。");
  const { set, error } = stepFields(b);
  if (error) return error;
  const db = env.CLASS_DB, now = Date.now();
  const touch = (task) => db.prepare("UPDATE lab_tasks SET updated_at = ? WHERE id = ?").bind(now, task);
  if (b.id !== undefined) {
    const id = Number(b.id), cols = Object.keys(set);
    if (!Number.isInteger(id)) return fail(400, "bad_id", "步驟的編號不對。");
    if (!cols.length) return fail(400, "empty", "沒有要改的欄位。");
    const row = await db.prepare("SELECT task_id FROM lab_task_steps WHERE id = ?").bind(id).first();
    if (!row) return fail(404, "not_found", "找不到這個步驟。");
    await db.batch([
      db.prepare(`UPDATE lab_task_steps SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ?`)
        .bind(...cols.map((c) => set[c]), now, id),
      touch(row.task_id),
    ]);
    return json({ ok: true, id, task: row.task_id });
  }
  const task = Number(b.task_id);
  if (!Number.isInteger(task)) return fail(400, "bad_id", "要指定是哪一個任務的步驟。");
  if (!set.title) return fail(400, "bad_title", "步驟要有名稱。");
  const last = await db.prepare(
    "SELECT t.id, (SELECT MAX(seq) FROM lab_task_steps WHERE task_id = t.id) AS seq FROM lab_tasks t WHERE t.id = ?").bind(task).first();
  if (!last) return fail(404, "not_found", "找不到這個任務。");
  const [ins] = await db.batch([
    db.prepare("INSERT INTO lab_task_steps (task_id, seq, title, status, note, link, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(task, set.seq ?? (last.seq ?? 0) + 1, set.title, set.status ?? "todo", set.note ?? "", set.link ?? "", now),
    touch(task),
  ]);
  return json({ ok: true, id: ins.meta.last_row_id, task });
}

// 刪除：{ step_id } 刪一個步驟；{ task_id } 刪整個任務和它的步驟。兩個都帶時只刪步驟。
export async function removeTask(request, env) {
  const b = await bodyOf(request);
  const db = env.CLASS_DB;
  if (b?.step_id !== undefined) {
    const id = Number(b.step_id);
    const row = Number.isInteger(id) ? await db.prepare("SELECT task_id FROM lab_task_steps WHERE id = ?").bind(id).first() : null;
    if (!row) return fail(404, "not_found", "找不到這個步驟。");
    await db.batch([
      db.prepare("DELETE FROM lab_task_steps WHERE id = ?").bind(id),
      db.prepare("UPDATE lab_tasks SET updated_at = ? WHERE id = ?").bind(Date.now(), row.task_id),
    ]);
    return json({ ok: true, task: row.task_id });
  }
  if (b?.task_id !== undefined) {
    const id = Number(b.task_id);
    if (!Number.isInteger(id)) return fail(400, "bad_id", "任務的編號不對。");
    const [, del] = await db.batch([
      db.prepare("DELETE FROM lab_task_steps WHERE task_id = ?").bind(id),
      db.prepare("DELETE FROM lab_tasks WHERE id = ?").bind(id),
    ]);
    if (!del.meta.changes) return fail(404, "not_found", "找不到這個任務。");
    return json({ ok: true });
  }
  return fail(400, "bad_delete", "要指定刪哪一個步驟或哪一個任務。");
}
