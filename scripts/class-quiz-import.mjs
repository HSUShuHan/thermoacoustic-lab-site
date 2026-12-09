// 快問快答題庫匯入：Zuvio「計分測驗」CSV（Big5）→ D1 quiz_sets / quiz_questions。
// 每個「4,<標題>」列是一組題目；其下「a,題幹,配分,答案,選項…」是選擇題（問答題 b 列略過）。
// 例題推導挖空另用 JSON（Ch5_ExampleBlanks.json）：{ "sets": [ { "key": "5-7a", "title": …, "questions": [
//   { "kind": "num", "stem": …, "value": 14.95, "tol": 0.02, "unit": "kJ/kg", "points": 100 },
//   { "kind": "mc", "stem": …, "options": ["A. …", …], "answer": 0, "points": 100 } ] } ] }
//   題組 id ＝ <course>/Ex/<key>，投影片按鈕 \quizlink{Ex}{5-7a}。
// 題組也可直接給 "id"（網頁版觀念題用，scripts/quiz/build_web.py 產生），會取代同 id 的 CSV 版。
// 選擇題加 "reason": true 會在選項下方多一個理由欄（學生一句話說明，不計分）；"reason": "draw" 則是手寫或拍照（不能打字），"reason": "both" 是打字另可加手寫或照片。
// 觀念題（題組 id 含 _ConceptQuiz/）沒寫 reason 時預設有理由欄（user 2026-12-09）；不要的題目寫 "reason": false。
// 題目與選項的數學式用 LaTeX（$…$），網頁以 KaTeX 顯示；**粗體** 會顯示成粗體。
// 重複匯入同一檔會更新題目文字與答案，不影響已作答紀錄。
//
//   node scripts/class-quiz-import.mjs --course thermodynamics <Ch7_ConceptQuiz.csv | Ch5_ExampleBlanks.json> … [--remote] [--dry-run]
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
const flag = (k) => args.includes(`--${k}`);
const course = opt("course");
if (!["dynamics", "thermodynamics"].includes(course)) throw new Error("--course 必須是 dynamics / thermodynamics");
const files = args.filter((a, i) => /\.(csv|json)$/.test(a) && args[i - 1] !== "--course");

// 簡易 CSV 解析（雙引號欄位、"" 跳脫）
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const sq = (s) => `'${String(s).replace(/'/g, "''")}'`;
const sql = [];
let nSets = 0, nQs = 0;
for (const f of files) {
  let source = basename(f).replace(/\.(csv|json)$/, "");
  let set = null, pos = 0;
  const flush = () => {
    if (!set || !set.qs.length) return;
    sql.push(`INSERT INTO quiz_sets (id, course, source, pos, title) VALUES (${sq(set.id)}, ${sq(course)}, ${sq(source)}, ${set.pos}, ${sq(set.title)})
  ON CONFLICT(id) DO UPDATE SET title = excluded.title, pos = excluded.pos;`);
    const nul = (v) => (v === undefined || v === null ? "NULL" : typeof v === "number" ? v : sq(v));
    set.qs.forEach((q, i) => sql.push(`INSERT INTO quiz_questions (set_id, n, stem, options, answer, points, kind, value, tol, unit, reason) VALUES (${sq(set.id)}, ${i + 1}, ${sq(q.stem)}, ${sq(JSON.stringify(q.options ?? []))}, ${q.answer ?? -1}, ${q.points}, ${sq(q.kind ?? "mc")}, ${nul(q.value)}, ${nul(q.tol)}, ${nul(q.unit)}, ${q.reason === "draw" ? 2 : q.reason === "both" ? 3 : (q.reason ?? ((q.kind ?? "mc") === "mc" && /_ConceptQuiz\//.test(set.id))) ? 1 : 0})
  ON CONFLICT(set_id, n) DO UPDATE SET stem = excluded.stem, options = excluded.options, answer = excluded.answer, points = excluded.points, kind = excluded.kind, value = excluded.value, tol = excluded.tol, unit = excluded.unit, reason = excluded.reason;`));
    nSets++; nQs += set.qs.length;
  };
  if (f.endsWith(".json")) {
    const doc = JSON.parse(readFileSync(f, "utf8"));
    if (doc.source) source = doc.source;
    for (const s of doc.sets) {
      flush();
      pos++;
      for (const q of s.questions) {
        if (q.kind === "num" ? !Number.isFinite(q.value) : !(q.answer >= 0 && q.answer < (q.options ?? []).length)) throw new Error(`${source} ${s.key}「${q.stem}」答案不正確`);
      }
      if (s.id && !s.id.startsWith(`${course}/`)) throw new Error(`${s.id} 不屬於 ${course}`);
      set = { id: s.id ?? `${course}/Ex/${s.key}`, pos, title: s.title, qs: s.questions };
    }
    flush();
    continue;
  }
  const rows = parseCsv(new TextDecoder("big5").decode(readFileSync(f))).slice(1);
  for (const r of rows) {
    if (r[0] === "4") {
      flush();
      pos++;
      set = { id: `${course}/${source}/${String(pos).padStart(2, "0")}`, pos, title: r[1].trim(), qs: [] };
    } else if (r[0] === "a" && set) {
      const options = r.slice(4).map((s) => s.trim()).filter(Boolean);
      const answer = Number(r[3]) - 1;
      if (!(answer >= 0 && answer < options.length)) throw new Error(`${source}「${r[1]}」答案欄不正確：${r[3]}`);
      set.qs.push({ kind: "mc", stem: r[1].trim(), options, answer, points: Number(r[2]) || 0 });
    }
  }
  flush();
}
console.log(`${files.length} 個檔案，${nSets} 組、${nQs} 題 → ${flag("remote") ? "remote" : "local"} D1`);
if (flag("dry-run")) { console.log(sql.slice(0, 4).join("\n")); process.exit(0); }
const dir = mkdtempSync(join(tmpdir(), "quiz-"));
const file = join(dir, "quiz.sql");
writeFileSync(file, sql.join("\n") + "\n");
try {
  execFileSync("npx", ["wrangler", "d1", "execute", "thermoacoustic-class", flag("remote") ? "--remote" : "--local", "--file", file], { stdio: "inherit" });
} finally { rmSync(dir, { recursive: true }); }
