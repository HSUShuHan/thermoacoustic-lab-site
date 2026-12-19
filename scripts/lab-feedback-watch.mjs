#!/usr/bin/env node
// 實驗室回饋區的值班工具：等學生的新訊息、看內容、以助理身分回覆。不含任何密鑰；
// 管理 token 讀自 ~/.config/thermoacoustic-lab/feedback.json（adminToken），不會印出來。
//
//   node scripts/lab-feedback-watch.mjs              每 60 秒查一次，有學生的新訊息才印出並結束（放背景跑）
//   node scripts/lab-feedback-watch.mjs --once       查一次就結束
//   node scripts/lab-feedback-watch.mjs --show 8     印出第 8 則的整串對話
//   node scripts/lab-feedback-watch.mjs --reply 8 回覆.txt [--status open|answered|closed] [--no-mail] [--dry]
//   node scripts/lab-feedback-watch.mjs --reply 8 回覆.txt --photo 圖一.png --photo 圖二.jpg    回覆附圖（JPEG、PNG、WebP，最多 6 張、每張 3 MB）
//   node scripts/lab-feedback-watch.mjs --ack        目前待回的項目記為「看過、先不回」，下次不再提醒
//
// 「待回」＝狀態是 open，而且最後一則訊息是學生寫的（沒有任何回覆也算）。
// 照片存到 ~/.config/thermoacoustic-lab/photos/<則>-<張>.jpg，回覆附的圖存成 <則>-r<回覆>-<張>.<副檔名>，路徑會印出來。
// 影片不上傳：把連結貼在回覆的文字裡，頁面上會變成可以點的連結。
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, basename, extname } from "node:path";

const DIR = join(homedir(), ".config/thermoacoustic-lab");
const API = "https://thermoacoustictw.org/api/lab";
const TOKEN = JSON.parse(readFileSync(join(DIR, "feedback.json"), "utf8")).adminToken;
const SEEN = join(DIR, "watch-seen.json");
const args = process.argv.slice(2);
const has = (k) => args.includes(k);
const val = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const vals = (k) => args.flatMap((a, i) => (a === k && args[i + 1] !== undefined ? [args[i + 1]] : []));
const TYPES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const when = (ms) => (ms ? new Date(ms).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false }) : "");
const WHO = { student: "學生", assistant: "助理", teacher: "老師" };
const KIND = { question: "提問", report: "回報", done: "完成一步", note: "其他" };

async function list() {
  const r = await fetch(API + "/feedback", { headers: { "x-lab-token": TOKEN } });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return (await r.json()).items;
}
const seen = () => (existsSync(SEEN) ? JSON.parse(readFileSync(SEEN, "utf8")) : {});
const count = (it) => 1 + it.replies.length;
function pending(items) {
  const s = seen();
  return items.filter((it) => {
    const last = it.replies.length ? it.replies[it.replies.length - 1].author : "student";
    return it.status === "open" && last === "student" && s[it.id] !== count(it);
  });
}
async function photos(it) {
  const out = [];
  for (const p of it.photos || []) {
    const file = join(DIR, "photos", `${it.id}-${p.n}.jpg`);
    if (!existsSync(file)) {
      const r = await fetch(`${API}/photo?id=${it.id}&n=${p.n}`, { headers: { "x-lab-token": TOKEN } });
      if (!r.ok) { out.push(`（第 ${p.n} 張讀不到：HTTP ${r.status}）`); continue; }
      mkdirSync(join(DIR, "photos"), { recursive: true });
      writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    }
    out.push(file);
  }
  return out;
}
// 回覆附的圖：副檔名照伺服器回的格式，所以先找三種副檔名有沒有已經存過的
async function replyPhotos(it, r) {
  const out = [];
  for (const p of r.photos || []) {
    const stem = join(DIR, "photos", `${it.id}-r${r.id}-${p.n}`);
    let file = Object.values(EXT).map((e) => `${stem}.${e}`).find((f) => existsSync(f));
    if (!file) {
      const res = await fetch(`${API}/photo?id=${it.id}&r=${r.id}&n=${p.n}`, { headers: { "x-lab-token": TOKEN } });
      if (!res.ok) { out.push(`（第 ${p.n} 張讀不到：HTTP ${res.status}）`); continue; }
      file = `${stem}.${EXT[(res.headers.get("content-type") || "").split(";")[0].trim()] || "jpg"}`;
      mkdirSync(join(DIR, "photos"), { recursive: true });
      writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    }
    out.push(file);
  }
  return out;
}
async function print(it) {
  console.log("=".repeat(60));
  console.log(`第 ${it.id} 則｜頁面 ${it.page}｜${KIND[it.kind] || it.kind}｜狀態 ${it.status}｜${it.author || ""}｜${when(it.at)}`);
  if (it.sectionTitle || it.section) console.log(`章節：${it.sectionTitle || it.section}`);
  console.log(`學生：\n${it.body}`);
  if (it.nas) console.log(`NAS 檔名：${it.nas}`);
  if (it.ai) console.log(`學生貼的 AI 回答：\n${it.ai}`);
  const ph = await photos(it);
  if (ph.length) console.log("照片：\n" + ph.join("\n"));
  for (const r of it.replies) {
    console.log(`--- ${WHO[r.author] || r.author}（${when(r.at)}）：\n${r.body}`);
    const rp = await replyPhotos(it, r);
    if (rp.length) console.log("這則回覆附的圖：\n" + rp.join("\n"));
  }
}

if (has("--reply")) {
  const id = Number(val("--reply")), file = args[args.indexOf("--reply") + 2];
  const body = { id, author: "assistant", body: readFileSync(file, "utf8").trim() };
  if (val("--status")) body.status = val("--status");
  if (has("--no-mail")) body.notify = false;
  // --photo 可以重複：附圖時改用 multipart 表單送（欄位名稱和 JSON 的一樣），沒有附圖照舊送 JSON
  const pics = vals("--photo").map((f) => {
    const type = TYPES[extname(f).toLowerCase()];
    if (!type) { console.log(`附圖只收 JPEG、PNG、WebP：${f}`); process.exit(1); }
    if (!existsSync(f)) { console.log(`找不到這個檔案：${f}`); process.exit(1); }
    const data = readFileSync(f);
    if (data.length > 3e6) { console.log(`這張圖超過 3 MB：${f}`); process.exit(1); }
    return { file: f, type, data };
  });
  if (pics.length > 6) { console.log("一則回覆最多 6 張圖。"); process.exit(1); }
  if (has("--dry")) {
    console.log(JSON.stringify(body, null, 1));
    if (pics.length) console.log("附圖：\n" + pics.map((p) => `${p.file}（${p.type}，${p.data.length} bytes）`).join("\n"));
    process.exit(0);
  }
  let r;
  if (pics.length) {
    const fd = new FormData();
    fd.append("id", String(body.id)); fd.append("author", body.author); fd.append("body", body.body);
    if (body.status) fd.append("status", body.status);
    if (body.notify === false) fd.append("notify", "false");
    for (const p of pics) fd.append("photo", new Blob([p.data], { type: p.type }), basename(p.file));
    r = await fetch(API + "/reply", { method: "POST", headers: { "x-lab-token": TOKEN }, body: fd });
  } else {
    r = await fetch(API + "/reply", { method: "POST", headers: { "x-lab-token": TOKEN, "content-type": "application/json" }, body: JSON.stringify(body) });
  }
  console.log(r.status, await r.text());
  process.exit(r.ok ? 0 : 1);
}
if (has("--show")) {
  const it = (await list()).find((x) => x.id === Number(val("--show")));
  if (!it) { console.log("沒有這一則"); process.exit(1); }
  await print(it); process.exit(0);
}
if (has("--ack")) {
  const s = seen(), p = pending(await list());
  p.forEach((it) => { s[it.id] = count(it); });
  writeFileSync(SEEN, JSON.stringify(s));
  console.log(`記為已看過：${p.map((it) => it.id).join("、") || "（沒有待回的）"}`);
  process.exit(0);
}
for (;;) {
  let p = null;
  try { p = pending(await list()); } catch (e) { if (has("--once")) { console.log("讀不到回饋區：" + e.message); process.exit(1); } }
  if (p && p.length) {
    console.log(`有 ${p.length} 則學生的訊息待回（${when(Date.now())}）`);
    for (const it of p) await print(it);
    process.exit(0);
  }
  if (has("--once")) { console.log("沒有待回的訊息"); process.exit(0); }
  await sleep(60000);
}
