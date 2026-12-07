#!/usr/bin/env node
// 產生（或重發）投影片封面點名連結：一門課一條，舊連結立即失效。
// 連結本身是登入憑證，D1 只存 sha256；明文只寫進課程資料夾的 rollcall-link.tex（教師版投影片 \input，學生版不載入）。
// 用法：node scripts/class-link.mjs --course dynamics|thermodynamics --out <課程資料夾>/rollcall-link.tex [--by <教師 email>] [--remote]
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (k, d = null) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const course = opt("--course");
const out = opt("--out");
const by = opt("--by", "bookhsu@mail.ntut.edu.tw");
const remote = args.includes("--remote");
if (!["dynamics", "thermodynamics"].includes(course) || !out) {
  console.error("用法：node scripts/class-link.mjs --course dynamics|thermodynamics --out <path>/rollcall-link.tex [--remote]");
  process.exit(1);
}

const token = randomBytes(32).toString("base64url");
const hash = createHash("sha256").update(token).digest("hex");
const q = (v) => `'${String(v).replace(/'/g, "''")}'`;
const sql = `INSERT INTO classroom_links (course, token_hash, created_at, created_by) VALUES (${q(course)}, ${q(hash)}, ${Date.now()}, ${q(by)})
  ON CONFLICT (course) DO UPDATE SET token_hash = excluded.token_hash, created_at = excluded.created_at, created_by = excluded.created_by, last_used_at = NULL, uses = 0;
DELETE FROM sessions WHERE role = 'classroom' AND course = ${q(course)};`;
const dir = mkdtempSync(join(tmpdir(), "class-link-"));
try {
  writeFileSync(join(dir, "link.sql"), sql);
  execFileSync("npx", ["wrangler", "d1", "execute", "thermoacoustic-class", remote ? "--remote" : "--local", "--file", join(dir, "link.sql")], { stdio: ["ignore", "ignore", "inherit"] });
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const host = remote ? "https://thermoacoustictw.org" : "http://localhost:8788";
writeFileSync(out, `% 自動產生（${new Date().toISOString().slice(0, 10)}）：${course} 課堂點名連結，教師版投影片封面右下角的「開始點名」。
% 連結本身是登入憑證：勿外流、勿放進學生版或網站。只在上課時段有效；外流時到教師後台作廢，再重跑
%   node scripts/class-link.mjs --course ${course} --out <這個檔> --remote
% 並重新編譯教師版投影片。slide.tex 只在 jobname = slide 時載入本檔（否則 \\rollcallbutton 為空）。
\\newcommand{\\rollcallbutton}{%
  \\begin{tikzpicture}[remember picture,overlay]
    \\node[anchor=south east, xshift=-7mm, yshift=9mm, fill=white, draw=red!75!black, line width=1pt,
          inner xsep=10pt, inner ysep=6pt, text=red!75!black, font=\\large\\bfseries]
      at (current page.south east) {\\href{${host}/api/class/go/${token}}{開始點名}};
  \\end{tikzpicture}%
}
% Concept Quiz 頁右上角的「快問快答」：同一個憑證，登入後直接開快問快答投影頁並選好題組。
% 用法：\\quizlink{Ch5}{3} ＝ Ch5_ConceptQuiz 的第 3 組（學生版沒有本檔，\\quizlink 為空）
\\newcommand{\\quizlink}[2]{%
  \\begin{tikzpicture}[remember picture,overlay]
    \\node[anchor=north east, xshift=-4mm, yshift=-2.5mm, fill=white, draw=orange!80!black, line width=.8pt,
          inner xsep=8pt, inner ysep=4pt, text=orange!80!black, font=\\small\\bfseries]
      at (current page.north east) {\\href{${host}/api/class/go/${token}?quiz=#1.#2}{快問快答}};
  \\end{tikzpicture}%
}
% sintef 版型（動力學）自動放在標題頁；自繪封面（熱力學）在封面 frame 內呼叫 \\rollcallbutton
\\addtobeamertemplate{title page}{}{\\rollcallbutton}
`);
console.log(`✓ ${course} 點名連結已${remote ? "更新到正式站" : "寫入本機 D1"}，舊連結失效。tex：${out}`);
