// 課堂系統「我的課堂紀錄」匯入：每位學生的課堂作答與點名統計 → D1 的 records。
// 資料含學號，只進 D1，不進 repo；產生的 SQL 寫到 repo 外的暫存檔再交給 wrangler 執行。
//
//   node scripts/class-records.mjs <records.json> [--remote] [--dry-run]
//
// records.json：{ course: "dynamics", students: { "<學號>": {
//     need: 24,            // 作答滿幾次平時成績就是 100
//     weight: 30,          // 平時成績佔學期總成績的百分比
//     asof: "2026-12-18",  // 紀錄整理到哪一天
//     score: 100,          // 平時成績
//     answers: [ { g: "zuvio", k: "quiz", t: "12.8 Attention Quiz", ok: 1, qs: […] }, // Zuvio 小考
//                { g: "zuvio", k: "photo" | "text" | "choice", n: 3, ok: 0 },    // Zuvio 課堂提問第 n 題（沒有正解）
//                { g: "class", d: "2026-12-07", t: "15.3 Concept Check", ok: 1, qs: […] } ], // 課堂系統題組
//       // qs：每小題 { s: "ok" 答對 | "x" 答錯 | "u" 未批改 | "-" 未作答, mine: "C", key: "A" }
//     days: [ { d: "2026-09-07", ok: 1 }, … ]   // 有點名的上課日
// } } }
// 同一門課重匯會整批取代（名單外的舊資料一併刪除）。
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const flag = (k) => args.includes(`--${k}`);
const input = args.find((a) => !a.startsWith("--"));
if (!input) throw new Error("用法：node scripts/class-records.mjs <records.json> [--remote] [--dry-run]");
const { course, students } = JSON.parse(readFileSync(input, "utf8"));
if (!/^[a-z-]+$/.test(course ?? "") || !students) throw new Error("records.json 需要 course 與 students");

const sq = (v) => `'${String(v).replace(/'/g, "''")}'`;
const now = Date.now();
const sql = [`DELETE FROM records WHERE course = ${sq(course)};`];
for (const [sid, d] of Object.entries(students)) {
  if (!/^\d{9}$/.test(sid)) throw new Error(`學號格式不對：${sid}`);
  if (!Array.isArray(d.answers) || !Array.isArray(d.days)) throw new Error(`${sid} 缺 answers 或 days`);
  sql.push(`INSERT INTO records (course, sid, data, updated) VALUES (${sq(course)}, ${sq(sid)}, ${sq(JSON.stringify(d))}, ${now});`);
}
console.log(`${course}：${Object.keys(students).length} 人`);

const dir = mkdtempSync(join(tmpdir(), "class-records-"));
const file = join(dir, `${course}.sql`);
writeFileSync(file, sql.join("\n") + "\n");
if (flag("dry-run")) {
  console.log(`  dry-run：SQL 在 ${file}`);
} else {
  try {
    execFileSync("npx", ["wrangler", "d1", "execute", "thermoacoustic-class", flag("remote") ? "--remote" : "--local", "--file", file], { stdio: "inherit" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
