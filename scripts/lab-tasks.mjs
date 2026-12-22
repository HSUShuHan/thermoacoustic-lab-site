#!/usr/bin/env node
// 任務總覽的維護工具：看每個任務做到哪一步、改步驟與任務的狀態、從 JSON 匯入任務。不含任何密鑰；
// 管理 token 讀自 ~/.config/thermoacoustic-lab/feedback.json（adminToken），不會印出來。
// 老師在清單頁（/slides/lab/feedback-admin 的「任務總覽」）看的就是這裡改的資料；任務內容與學生姓名只存 D1，不進 repo。
//
//   node scripts/lab-tasks.mjs                       印出所有任務與步驟（帶編號）
//   node scripts/lab-tasks.mjs --step 12 --status done [--note "12/22 量完"]
//   node scripts/lab-tasks.mjs --task 1 [--status active|paused|done] [--note "…"] [--due 2026-12-24]
//   node scripts/lab-tasks.mjs --import 任務.json [--dry]
//
// 步驟的狀態：todo（待做）、doing（進行中）、done（完成）、skipped（略過）。--due none 是清掉期限。
// --import 的檔案是陣列，一個任務一筆（JSON 檔放 repo 外面，裡面有學生姓名）：
//   [{ "title": "…", "students": "…", "pages": ["rms-guide"], "due": "2026-12-24" 或 null, "note": "…", "status": "active",
//      "steps": [{ "title": "…", "status": "todo", "note": "…", "link": "rms-ringdown#f23" }] }]
// 每次匯入都是新增，不會比對已經有的任務；--dry 只印出會送出的內容。
// 測試時用 --api http://127.0.0.1:8787/api/lab（或環境變數 LAB_API）指到本機的 wrangler dev。
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const DIR = join(homedir(), ".config/thermoacoustic-lab");
const args = process.argv.slice(2);
const has = (k) => args.includes(k);
const val = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const API = (val("--api") ?? process.env.LAB_API ?? "https://thermoacoustictw.org/api/lab").replace(/\/+$/, "");
const TOKEN = JSON.parse(readFileSync(join(DIR, "feedback.json"), "utf8")).adminToken;
const when = (ms) => (ms ? new Date(ms).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false }) : "");
const TASK = { active: "進行中", paused: "暫停", done: "結束" };
const STEP = { todo: "待做", doing: "進行中", done: "完成", skipped: "略過" };
const MARK = { todo: "[ ]", doing: "[>]", done: "[x]", skipped: "[-]" };
const WAIT = { reply: "等助理／老師回覆", student: "等學生", none: "—" };

async function call(method, path, body) {
  const r = await fetch(API + path, {
    method, headers: { "x-lab-token": TOKEN, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`HTTP ${r.status}${d.message ? "：" + d.message : ""}`);
  return d;
}
const die = (msg) => { console.log(msg); process.exit(1); };
// --status、--note、--due 裡有帶的才送
function changes(statuses, withDue) {
  const b = {};
  if (has("--status")) { if (!statuses[val("--status")]) die(`--status 只能是 ${Object.keys(statuses).join("、")}`); b.status = val("--status"); }
  if (has("--note")) b.note = val("--note") ?? "";
  if (withDue && has("--due")) {
    b.due = val("--due") === "none" ? null : val("--due");
    if (b.due !== null && !/^\d{4}-\d{2}-\d{2}$/.test(b.due ?? "")) die("--due 的格式是 YYYY-MM-DD，或 none");
  }
  if (!Object.keys(b).length) die(`要帶 --status${withDue ? "、--note 或 --due" : " 或 --note"}`);
  return b;
}
function print(t) {
  const live = t.steps.filter((s) => s.status !== "skipped");
  const a = t.activity;
  console.log("=".repeat(60));
  console.log(`任務 ${t.id}｜${t.title}｜${TASK[t.status] || t.status}｜完成 ${live.filter((s) => s.status === "done").length}/${live.length}${t.due ? "｜期限 " + t.due : ""}`);
  if (t.students) console.log(`學生：${t.students}`);
  if (t.pages.length) console.log(`頁面：${t.pages.join("、")}`);
  console.log(`現在等誰：${WAIT[a.waiting] || a.waiting}｜回饋 ${a.threads} 串（open ${a.open}）${a.lastAt ? `｜最後動靜 ${when(a.lastAt)}（第 ${a.lastThread} 則）` : ""}`);
  if (t.note) console.log(`備註：${t.note}`);
  for (const s of t.steps) {
    console.log(`  ${MARK[s.status] || s.status} 步驟 ${s.id}｜${s.title}｜${STEP[s.status] || s.status}${s.link ? "｜" + s.link : ""}${s.note ? "｜" + s.note : ""}`);
  }
}

try {
  if (has("--import")) {
    const list = JSON.parse(readFileSync(val("--import"), "utf8"));
    if (!Array.isArray(list)) die("匯入的檔案要是陣列，一個任務一筆。");
    for (const [i, t] of list.entries()) {
      // 沒寫 sort 的照檔案裡的順序排
      const body = { sort: i, ...t };
      if (has("--dry")) { console.log(JSON.stringify(body, null, 1)); continue; }
      const d = await call("POST", "/tasks", body);
      console.log(`已新增任務 ${d.id}（${d.steps} 步）：${body.title}`);
    }
    if (has("--dry")) console.log(`（--dry：以上 ${list.length} 個任務沒有送出；會送到 ${API}/tasks）`);
  } else if (has("--step")) {
    const id = Number(val("--step"));
    if (!Number.isInteger(id)) die("--step 後面要接步驟的編號");
    const d = await call("POST", "/task-step", { id, ...changes(STEP, false) });
    console.log(`已更新步驟 ${d.id}（任務 ${d.task}）`);
  } else if (has("--task")) {
    const id = Number(val("--task"));
    if (!Number.isInteger(id)) die("--task 後面要接任務的編號");
    const d = await call("POST", "/tasks", { id, ...changes(TASK, true) });
    console.log(`已更新任務 ${d.id}`);
  } else {
    const { tasks } = await call("GET", "/tasks");
    if (!tasks.length) console.log("還沒有任務");
    tasks.forEach(print);
  }
} catch (e) {
  die("沒有完成：" + e.message);
}
