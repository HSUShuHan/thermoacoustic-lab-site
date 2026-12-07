// 快問快答題庫匯入：Zuvio「計分測驗」CSV（Big5）→ D1 quiz_sets / quiz_questions。
// 每個「4,<標題>」列是一組題目；其下「a,題幹,配分,答案,選項…」是選擇題（問答題 b 列略過）。
// 重複匯入同一檔會更新題目文字與答案，不影響已作答紀錄。
//
//   node scripts/class-quiz-import.mjs --course thermodynamics <Ch7_ConceptQuiz.csv> … [--remote] [--dry-run]
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
const flag = (k) => args.includes(`--${k}`);
const course = opt("course");
if (!["dynamics", "thermodynamics"].includes(course)) throw new Error("--course 必須是 dynamics / thermodynamics");
const files = args.filter((a, i) => a.endsWith(".csv") && args[i - 1] !== "--course");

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
  const source = basename(f, ".csv");
  const rows = parseCsv(new TextDecoder("big5").decode(readFileSync(f))).slice(1);
  let set = null, pos = 0;
  const flush = () => {
    if (!set || !set.qs.length) return;
    sql.push(`INSERT INTO quiz_sets (id, course, source, pos, title) VALUES (${sq(set.id)}, ${sq(course)}, ${sq(source)}, ${set.pos}, ${sq(set.title)})
  ON CONFLICT(id) DO UPDATE SET title = excluded.title, pos = excluded.pos;`);
    set.qs.forEach((q, i) => sql.push(`INSERT INTO quiz_questions (set_id, n, stem, options, answer, points) VALUES (${sq(set.id)}, ${i + 1}, ${sq(q.stem)}, ${sq(JSON.stringify(q.options))}, ${q.answer}, ${q.points})
  ON CONFLICT(set_id, n) DO UPDATE SET stem = excluded.stem, options = excluded.options, answer = excluded.answer, points = excluded.points;`));
    nSets++; nQs += set.qs.length;
  };
  for (const r of rows) {
    if (r[0] === "4") {
      flush();
      pos++;
      set = { id: `${course}/${source}/${String(pos).padStart(2, "0")}`, pos, title: r[1].trim(), qs: [] };
    } else if (r[0] === "a" && set) {
      const options = r.slice(4).map((s) => s.trim()).filter(Boolean);
      const answer = Number(r[3]) - 1;
      if (!(answer >= 0 && answer < options.length)) throw new Error(`${source}「${r[1]}」答案欄不正確：${r[3]}`);
      set.qs.push({ stem: r[1].trim(), options, answer, points: Number(r[2]) || 0 });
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
