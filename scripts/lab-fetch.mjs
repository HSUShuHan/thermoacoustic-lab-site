#!/usr/bin/env node
// 下載某門課全部的實驗作業繳交檔（R2）與繳交清單（D1），給本機的自動初審程式用。
// 輸出：<out>/<學號>_<題號>.zip 與 <out>/submissions.csv（含沒交的已登記同學）。已下載且 SHA-256 相同的檔案不重抓。
// 下載後逐一核對 SHA-256 與上傳時記錄的一致。輸出資料夾含學生個資，不要放在 repo 裡。
// 用法：node scripts/lab-fetch.mjs --course dynamics|thermodynamics --out <資料夾> [--remote] [--config <wrangler 設定檔>]
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";

const BUCKET = "thermoacoustic-class-files";
const args = process.argv.slice(2);
const opt = (k, d = null) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const course = opt("--course");
const out = opt("--out") && resolve(opt("--out"));
const remote = args.includes("--remote");
const config = opt("--config");
if (!["dynamics", "thermodynamics"].includes(course) || !out) {
  console.error("用法：node scripts/lab-fetch.mjs --course dynamics|thermodynamics --out <資料夾> [--remote]");
  process.exit(1);
}

const where = remote ? "--remote" : "--local";
const cfg = config ? ["-c", config] : [];
const wrangler = (...a) => execFileSync("npx", ["wrangler", ...a, ...cfg], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "inherit"] });
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

const sql = `SELECT r.sid, r.name, r.klass, g.topic AS registered, s.topic, s.filename, s.size, s.sha256, s.uploaded_at, s.uploaded_by, s.uploads,
                    s.video_exp, s.video_self, s.file_key
               FROM roster r
               LEFT JOIN registrations g ON g.course = r.course AND g.sid = r.sid
               LEFT JOIN submissions s ON s.course = r.course AND s.sid = r.sid
              WHERE r.course = '${course}' AND r.status = 'active' AND (g.topic IS NOT NULL OR s.sid IS NOT NULL)
              ORDER BY r.sid`;
const rows = JSON.parse(wrangler("d1", "execute", "thermoacoustic-class", where, "--json", "--command", sql))[0].results;

mkdirSync(out, { recursive: true });
let got = 0, kept = 0, bad = 0;
for (const r of rows) {
  r.course = course;
  r.topic = r.topic ?? r.registered ?? "未登記";
  r.zip = "";
  if (!r.file_key) continue;
  const name = `${r.sid}_${r.topic}.zip`;
  const dest = join(out, name);
  if (existsSync(dest) && sha(dest) === r.sha256) { r.zip = name; kept++; continue; }
  const tmp = `${dest}.part`;
  wrangler("r2", "object", "get", `${BUCKET}/${r.file_key}`, "--file", tmp, where);
  if (sha(tmp) !== r.sha256) { console.error(`✗ ${r.sid} 下載的檔案 SHA-256 與上傳紀錄不符，留在 ${tmp}`); bad++; continue; }
  renameSync(tmp, dest);
  r.zip = name;
  got++;
}

const esc = (v) => (v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const iso = (ms) => (ms ? new Date(ms + 8 * 3600e3).toISOString().slice(0, 16).replace("T", " ") : "");
const cols = ["course", "sid", "name", "klass", "topic", "zip", "filename", "size", "uploaded_at", "uploads", "uploaded_by", "video_exp", "video_self", "sha256"];
const lines = [cols.join(",")];
for (const r of rows) lines.push(cols.map((c) => esc(c === "uploaded_at" ? iso(r[c]) : r[c])).join(","));
writeFileSync(join(out, "submissions.csv"), "﻿" + lines.join("\r\n") + "\r\n");
console.log(`${course}：已登記或已繳 ${rows.length} 人，有檔案 ${rows.filter((r) => r.file_key).length} 份（新下載 ${got}、沿用 ${kept}${bad ? `、核對失敗 ${bad}` : ""}）→ ${out}`);
