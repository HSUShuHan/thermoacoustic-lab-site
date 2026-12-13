// 實驗作業繳交（/api/class/lab/submit|links|file、/api/class/admin/submissions…）。
// 每人每門課一份 zip，存在 R2（binding CLASS_FILES），鍵固定為 lab/<course>/<sid>.zip，重傳直接覆蓋，只保留最後一份。
// 開放時間 courses.submit_open_at ～ 截止 courses.deadline_at；截止後學生不能再上傳或改影片連結，老師可以代傳（例如 Email 交的）。
// 上傳時先在伺服器讀壓縮檔的目錄，確認是 zip、沒有加密碼、裡面有 PDF 與 .tex，不合格的當場退回並說明原因。
// 存影片連結時順便試開，別人打不開（私人影片、雲端硬碟沒開分享）就在學生頁與後台標出來；只提醒、不擋。
import { findTopic } from "./topics.mjs";
import { fail, json, log, sha256 } from "./util.mjs";
import { sendReceipt } from "./mail.mjs";

export const MAX_MB = 25;
const MAX_BYTES = MAX_MB * 1024 * 1024;
const MAX_URL = 500;

const fileKey = (course, sid) => `lab/${course}/${sid}.zip`;
const noStorage = () => fail(503, "no-storage", "繳交功能尚未開通，請稍後再試，或照說明頁用 Email 繳交。");

// ---------- 讀 zip 的目錄（不解壓縮） ----------

// 回傳壓縮檔內的檔名；不是 zip、損毀或加密碼時丟出錯誤訊息（給學生看的中文）。
export function zipEntries(buf) {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  if (u8.length < 22 || dv.getUint32(0, true) !== 0x04034b50) throw new Error("這不是 zip 壓縮檔（或檔案是空的）。請把整個資料夾壓縮成 .zip 再上傳。");
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("壓縮檔損毀，讀不到檔案清單。請重新壓縮後再上傳。");
  let count = dv.getUint16(eocd + 10, true);
  let offset = dv.getUint32(eocd + 16, true);
  // ZIP64：數值放不下時改看 ZIP64 結尾紀錄
  if ((count === 0xffff || offset === 0xffffffff) && eocd >= 20 && dv.getUint32(eocd - 20, true) === 0x07064b50) {
    const z = Number(dv.getBigUint64(eocd - 12, true));
    if (z + 56 <= u8.length && dv.getUint32(z, true) === 0x06064b50) {
      count = Number(dv.getBigUint64(z + 32, true));
      offset = Number(dv.getBigUint64(z + 48, true));
    }
  }
  const names = [];
  const utf8 = new TextDecoder("utf-8");
  let p = offset;
  for (let k = 0; k < count; k++) {
    if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) throw new Error("壓縮檔損毀，讀不到檔案清單。請重新壓縮後再上傳。");
    const flags = dv.getUint16(p + 8, true);
    const n = dv.getUint16(p + 28, true), extra = dv.getUint16(p + 30, true), comment = dv.getUint16(p + 32, true);
    if (flags & 1) throw new Error("壓縮檔設了密碼，老師打不開。請不加密碼重新壓縮。");
    names.push(utf8.decode(u8.subarray(p + 46, p + 46 + n)));
    p += 46 + n + extra + comment;
  }
  // macOS 壓縮時多出的 __MACOSX/、._ 檔與資料夾本身不算
  return names.filter((s) => !s.endsWith("/") && !/(^|\/)__MACOSX\//.test(s) && !/(^|\/)\._/.test(s) && !/(^|\/)\.DS_Store$/.test(s));
}

function checkZip(buf) {
  const names = zipEntries(buf);
  const ext = (s) => s.toLowerCase().split(".").pop();
  const pdf = names.filter((s) => ext(s) === "pdf").length;
  const tex = names.filter((s) => ext(s) === "tex").length;
  if (!pdf) throw new Error("壓縮檔裡沒有 PDF。請先用 XeLaTeX 編譯報告，連同編譯出的 PDF 一起壓縮。");
  if (!tex) throw new Error("壓縮檔裡沒有 .tex 檔。請把整個報告資料夾（含 LaTeX 原始檔）一起壓縮。");
  return { n: names.length, pdf, tex };
}

// ---------- 共用 ----------

function cleanUrl(v) {
  const s = String(v ?? "").trim();
  if (!s) return null;
  if (s.length > MAX_URL) throw new Error("影片連結太長。");
  let u;
  try { u = new URL(s); } catch { throw new Error(`「${s.slice(0, 60)}」不是網址，請貼完整的影片連結（https:// 開頭）。`); }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("影片連結要是 https:// 開頭的網址。");
  return u.href;
}

// 試開影片連結：ok＝別人打得開，bad＝打不開（附原因），unknown＝暫時無法確認（逾時、對方擋連線）
async function probeLink(url) {
  if (!url) return null;
  const host = new URL(url).hostname;
  const get = (u) => fetch(u, { redirect: "follow", headers: { "user-agent": "Mozilla/5.0 (class-portal link check)" }, signal: AbortSignal.timeout(8000) });
  try {
    if (/(^|\.)youtube\.com$|^youtu\.be$/.test(host)) {
      const r = await get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`);
      if (r.ok) return { s: "ok", note: "" };
      if ([400, 401, 403, 404].includes(r.status)) return { s: "bad", note: "YouTube 影片設成私人、已刪除，或網址不對。請設成「不公開」或「公開」。" };
      return { s: "unknown", note: `YouTube 回應 ${r.status}` };
    }
    const r = await get(url);
    if (/accounts\.google\.com|ServiceLogin/.test(r.url)) return { s: "bad", note: "要登入才能看。請把分享設成「知道連結的任何人」都能檢視。" };
    if (r.ok) return { s: "ok", note: "" };
    if ([401, 403, 404, 410].includes(r.status)) return { s: "bad", note: `打不開（HTTP ${r.status}），請確認網址與分享設定。` };
    return { s: "unknown", note: `HTTP ${r.status}` };
  } catch {
    return { s: "unknown", note: "連線逾時" };
  }
}

const probeBoth = async (exp, self) => {
  const [a, b] = await Promise.all([probeLink(exp), probeLink(self)]);
  return [a ? JSON.stringify(a) : null, b ? JSON.stringify(b) : null];
};

async function courseRow(env, course) {
  return env.CLASS_DB.prepare("SELECT slug, submit_open_at, deadline_at FROM courses WHERE slug = ?").bind(course).first();
}

export function windowOf(c, now = Date.now()) {
  if (!c?.submit_open_at || now < c.submit_open_at) return "notyet";
  if (c.deadline_at && now > c.deadline_at) return "closed";
  return "open";
}

const WINDOW_MSG = { notyet: "繳交尚未開放。", closed: "已超過繳交期限，無法再上傳或修改。有特殊狀況請聯絡老師。" };

// 學生頁 /me 用：這門課的繳交狀態
export async function submissionOf(env, course, sid) {
  const s = await env.CLASS_DB.prepare(
    "SELECT topic, filename, size, uploaded_at, uploads, entries, video_exp, video_self, links_at, exp_check, self_check, file_key FROM submissions WHERE course = ? AND sid = ?",
  ).bind(course, sid).first();
  if (!s) return null;
  const { file_key, entries, exp_check, self_check, ...rest } = s;
  return { ...rest, hasFile: Boolean(file_key), entries: entries ? JSON.parse(entries) : null,
    expCheck: exp_check ? JSON.parse(exp_check) : null, selfCheck: self_check ? JSON.parse(self_check) : null };
}

// 讀 multipart 表單；超過大小在讀進記憶體之前就擋掉
async function readForm(request) {
  const len = Number(request.headers.get("content-length") ?? 0);
  if (len > MAX_BYTES + 1024 * 1024) throw Object.assign(new Error(`檔案超過 ${MAX_MB} MB。請先把照片縮小再壓縮；影片不要放進壓縮檔，貼連結即可。`), { status: 413 });
  const form = await request.formData().catch(() => null);
  if (!form) throw new Error("上傳的資料格式不對，請重新整理頁面再試一次。");
  return form;
}

// 把檔案存進 R2 並寫入紀錄；links 為 undefined 時不動影片連結
async function store(env, { course, sid, topic, file, by, links }) {
  if (!(file instanceof File) || !file.size) throw new Error("請選擇要上傳的 zip 檔。");
  if (file.size > MAX_BYTES) throw Object.assign(new Error(`檔案 ${(file.size / 1048576).toFixed(1)} MB，超過 ${MAX_MB} MB。請先把照片縮小再壓縮；影片不要放進壓縮檔，貼連結即可。`), { status: 413 });
  if (!/\.zip$/i.test(file.name)) throw new Error("只收 .zip 壓縮檔（不收 .rar、.7z）。");
  const buf = await file.arrayBuffer();
  const entries = checkZip(buf);
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", buf))].map((x) => x.toString(16).padStart(2, "0")).join("");
  const key = fileKey(course, sid);
  const name = file.name.slice(-200);
  await env.CLASS_FILES.put(key, buf, {
    httpMetadata: { contentType: "application/zip" },
    customMetadata: { course, sid, filename: encodeURIComponent(name), sha256: hash },
  });
  const now = Date.now();
  const [ce, cs] = links ? await probeBoth(links.exp, links.self) : [null, null];
  await env.CLASS_DB.prepare(
    `INSERT INTO submissions (course, sid, topic, file_key, filename, size, sha256, entries, uploaded_at, uploaded_by, uploads, video_exp, video_self, links_at, exp_check, self_check)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, ?11, ?12, ?13, ?15, ?16)
     ON CONFLICT (course, sid) DO UPDATE SET topic = ?3, file_key = ?4, filename = ?5, size = ?6, sha256 = ?7, entries = ?8,
       uploaded_at = ?9, uploaded_by = ?10, uploads = uploads + 1,
       video_exp = CASE WHEN ?14 THEN ?11 ELSE video_exp END, video_self = CASE WHEN ?14 THEN ?12 ELSE video_self END,
       links_at = CASE WHEN ?14 THEN ?13 ELSE links_at END,
       exp_check = CASE WHEN ?14 THEN ?15 ELSE exp_check END, self_check = CASE WHEN ?14 THEN ?16 ELSE self_check END`,
  ).bind(course, sid, topic, key, name, file.size, hash, JSON.stringify(entries), now, by,
    links?.exp ?? null, links?.self ?? null, links ? now : null, links ? 1 : 0, ce, cs).run();
  return { size: file.size, entries, name };
}

function fileResponse(obj, downloadName) {
  return new Response(obj.body, {
    headers: {
      "content-type": "application/zip",
      "content-length": String(obj.size),
      "content-disposition": `attachment; filename="${downloadName.replace(/[^\w.-]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
      "cache-control": "no-store",
    },
  });
}

// 繳交通知信在回應送出後才寄（waitUntil），不拖慢學生的上傳
function receipt(ctx, env, course, sid, topic, kind) {
  const job = sendReceipt(env, { course, sid, kind, title: topic ? findTopic(course, topic)?.title ?? "" : "" });
  if (ctx?.waitUntil) ctx.waitUntil(job);
}

// ---------- 學生 ----------

async function enrolled(env, course, sid) {
  return env.CLASS_DB.prepare(
    `SELECT r.sid, g.topic FROM roster r LEFT JOIN registrations g ON g.course = r.course AND g.sid = r.sid
      WHERE r.course = ? AND r.sid = ? AND r.status = 'active'`,
  ).bind(course, sid).first();
}

async function studentUpload(request, env, user, ctx) {
  if (!env.CLASS_FILES) return noStorage();
  let form;
  try { form = await readForm(request); } catch (e) { return fail(e.status ?? 400, "bad-upload", e.message); }
  const course = String(form.get("course") ?? "");
  const r = await enrolled(env, course, user.sid);
  if (!r) return fail(403, "not-enrolled", "你不在這門課的名單中。");
  if (!r.topic) return fail(403, "no-topic", "你還沒有登記題目，請先選題再繳交。");
  const w = windowOf(await courseRow(env, course));
  if (w !== "open") return fail(403, w, WINDOW_MSG[w]);
  try {
    const links = { exp: cleanUrl(form.get("videoExp")), self: cleanUrl(form.get("videoSelf")) };
    const s = await store(env, { course, sid: user.sid, topic: r.topic, file: form.get("file"), by: user.email, links });
    await log(env, user.email, "submit", { course, sid: user.sid, detail: `${s.name}（${(s.size / 1048576).toFixed(1)} MB，${s.entries.n} 個檔案）` });
    receipt(ctx, env, course, user.sid, r.topic, "upload");
    return json({ ok: true });
  } catch (e) {
    return fail(e.status ?? 400, "bad-file", e.message);
  }
}

async function saveLinks(env, user, body, ctx) {
  const { course } = body ?? {};
  const r = await enrolled(env, course, user.sid);
  if (!r) return fail(403, "not-enrolled", "你不在這門課的名單中。");
  if (!r.topic) return fail(403, "no-topic", "你還沒有登記題目，請先選題再繳交。");
  const w = windowOf(await courseRow(env, course));
  if (w !== "open") return fail(403, w, WINDOW_MSG[w]);
  let exp, self;
  try { exp = cleanUrl(body.videoExp); self = cleanUrl(body.videoSelf); } catch (e) { return fail(400, "bad-url", e.message); }
  const now = Date.now();
  const [ce, cs] = await probeBoth(exp, self);
  await env.CLASS_DB.prepare(
    `INSERT INTO submissions (course, sid, topic, video_exp, video_self, links_at, exp_check, self_check) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
     ON CONFLICT (course, sid) DO UPDATE SET video_exp = ?4, video_self = ?5, links_at = ?6, exp_check = ?7, self_check = ?8`,
  ).bind(course, user.sid, r.topic, exp, self, now, ce, cs).run();
  receipt(ctx, env, course, user.sid, r.topic, "links");
  await log(env, user.email, "submit-links", { course, sid: user.sid, detail: [exp ? "實驗影片" : "", self ? "自述影片" : ""].filter(Boolean).join("、") || "(清空)" });
  return json({ ok: true });
}

// 送出前預覽：只試開連結、不儲存，讓學生在確認送出前就知道別人打不打得開
async function probeOnly(env, user, body) {
  const r = await enrolled(env, body?.course, user.sid);
  if (!r) return fail(403, "not-enrolled", "你不在這門課的名單中。");
  let exp, self;
  try { exp = cleanUrl(body.videoExp); self = cleanUrl(body.videoSelf); } catch (e) { return fail(400, "bad-url", e.message); }
  const [a, b] = await Promise.all([probeLink(exp), probeLink(self)]);
  return json({ exp: a, self: b });
}

async function ownFile(env, user, url) {
  if (!env.CLASS_FILES) return noStorage();
  const course = url.searchParams.get("course") ?? "";
  const s = await env.CLASS_DB.prepare("SELECT file_key, filename FROM submissions WHERE course = ? AND sid = ?").bind(course, user.sid).first();
  const obj = s?.file_key ? await env.CLASS_FILES.get(s.file_key) : null;
  if (!obj) return fail(404, "no-file", "你還沒有上傳檔案。");
  return fileResponse(obj, s.filename || `${user.sid}.zip`);
}

// ---------- 教師 ----------

async function list(env, url) {
  const course = url.searchParams.get("course");
  const c = await env.CLASS_DB.prepare("SELECT slug, submit_open_at, deadline_at FROM courses WHERE slug = ?").bind(course).first();
  if (!c) return fail(404, "no-course", "沒有這門課。");
  const { results } = await env.CLASS_DB.prepare(
    `SELECT r.sid, r.name, r.klass, r.status, g.topic AS registered, s.topic, s.filename, s.size, s.sha256, s.entries,
            s.uploaded_at, s.uploaded_by, s.uploads, s.video_exp, s.video_self, s.links_at, s.exp_check, s.self_check, s.file_key IS NOT NULL AS has_file
       FROM roster r
       LEFT JOIN registrations g ON g.course = r.course AND g.sid = r.sid
       LEFT JOIN submissions s ON s.course = r.course AND s.sid = r.sid
      WHERE r.course = ? ORDER BY r.sid`,
  ).bind(course).all();
  return json({
    course: c,
    window: windowOf(c),
    storage: Boolean(env.CLASS_FILES),
    maxMb: MAX_MB,
    rows: results.map((r) => ({ ...r, has_file: Boolean(r.has_file), entries: r.entries ? JSON.parse(r.entries) : null,
      exp_check: r.exp_check ? JSON.parse(r.exp_check) : null, self_check: r.self_check ? JSON.parse(r.self_check) : null, title: r.registered ? findTopic(course, r.registered)?.title ?? null : null })),
  });
}

async function teacherFile(env, url) {
  if (!env.CLASS_FILES) return noStorage();
  const course = url.searchParams.get("course") ?? "", sid = url.searchParams.get("sid") ?? "";
  const s = await env.CLASS_DB.prepare("SELECT file_key, topic FROM submissions WHERE course = ? AND sid = ?").bind(course, sid).first();
  const obj = s?.file_key ? await env.CLASS_FILES.get(s.file_key) : null;
  if (!obj) return fail(404, "no-file", "這位同學沒有上傳檔案。");
  return fileResponse(obj, `${sid}_${s.topic ?? "未登記"}.zip`);
}

// 老師代傳（Email 交的、截止後經同意補交的）：不檢查開放時間，也不要求已登記題目
async function teacherUpload(request, env, user, url, ctx) {
  if (!env.CLASS_FILES) return noStorage();
  const course = url.searchParams.get("course") ?? "", sid = url.searchParams.get("sid") ?? "";
  const r = await env.CLASS_DB.prepare(
    "SELECT r.sid, g.topic FROM roster r LEFT JOIN registrations g ON g.course = r.course AND g.sid = r.sid WHERE r.course = ? AND r.sid = ?",
  ).bind(course, sid).first();
  if (!r) return fail(404, "no-student", "名單中沒有這位同學。");
  try {
    const form = await readForm(request);
    const s = await store(env, { course, sid, topic: r.topic, file: form.get("file"), by: user.email });
    await log(env, user.email, "admin-submit", { course, sid, detail: `${s.name}（${(s.size / 1048576).toFixed(1)} MB，${s.entries.n} 個檔案）` });
    receipt(ctx, env, course, sid, r.topic, "teacher-upload");
    return json({ ok: true });
  } catch (e) {
    return fail(e.status ?? 400, "bad-file", e.message);
  }
}

async function teacherLinks(env, user, body, ctx) {
  const { course, sid } = body ?? {};
  const r = await env.CLASS_DB.prepare(
    "SELECT r.sid, g.topic FROM roster r LEFT JOIN registrations g ON g.course = r.course AND g.sid = r.sid WHERE r.course = ? AND r.sid = ?",
  ).bind(course, sid).first();
  if (!r) return fail(404, "no-student", "名單中沒有這位同學。");
  let exp, self;
  try { exp = cleanUrl(body.videoExp); self = cleanUrl(body.videoSelf); } catch (e) { return fail(400, "bad-url", e.message); }
  const now = Date.now();
  const [ce, cs] = await probeBoth(exp, self);
  await env.CLASS_DB.prepare(
    `INSERT INTO submissions (course, sid, topic, video_exp, video_self, links_at, exp_check, self_check) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
     ON CONFLICT (course, sid) DO UPDATE SET video_exp = ?4, video_self = ?5, links_at = ?6, exp_check = ?7, self_check = ?8`,
  ).bind(course, sid, r.topic, exp, self, now, ce, cs).run();
  receipt(ctx, env, course, sid, r.topic, "teacher-links");
  await log(env, user.email, "admin-submit-links", { course, sid, detail: [exp ? "實驗影片" : "", self ? "自述影片" : ""].filter(Boolean).join("、") || "(清空)" });
  return json({ ok: true });
}

async function exportCsv(env, url) {
  const course = url.searchParams.get("course");
  const { results } = await env.CLASS_DB.prepare(
    `SELECT r.sid, r.name, r.klass, r.status, g.topic AS registered, s.topic, s.filename, s.size, s.sha256, s.uploaded_at, s.uploaded_by, s.uploads,
            s.video_exp, s.video_self, s.file_key
       FROM roster r LEFT JOIN registrations g ON g.course = r.course AND g.sid = r.sid
       LEFT JOIN submissions s ON s.course = r.course AND s.sid = r.sid
      WHERE r.course = ? ORDER BY r.sid`,
  ).bind(course).all();
  const esc = (v) => (v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const fmt = (ms) => (ms ? new Date(ms + 8 * 3600e3).toISOString().slice(0, 16).replace("T", " ") : "");
  const lines = [["學號", "姓名", "班級", "狀態", "題號", "檔名", "大小(MB)", "上傳時間", "上傳次數", "上傳者", "SHA-256", "實驗影片", "自述影片", "R2 鍵"].join(",")];
  for (const r of results) {
    lines.push([r.sid, r.name, r.klass, r.status === "active" ? "" : "撤選", r.topic ?? r.registered, r.filename, r.size ? (r.size / 1048576).toFixed(2) : "",
      fmt(r.uploaded_at), r.uploads ?? "", r.uploaded_by, r.sha256, r.video_exp, r.video_self, r.file_key].map(esc).join(","));
  }
  return new Response("﻿" + lines.join("\r\n"), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="submissions-${course}.csv"`, "cache-control": "no-store" },
  });
}

// ---------- 路由 ----------

// multipart 上傳要在 api.mjs 解析 JSON 之前處理
export async function handleSubmitUpload(request, env, url, user, path, ctx) {
  if (path === "/lab/submit" && user.role === "student") return studentUpload(request, env, user, ctx);
  if (path === "/admin/submit" && user.role === "teacher") return teacherUpload(request, env, user, url, ctx);
  return null;
}

export async function handleSubmit(request, env, url, user, body, path, ctx) {
  const method = request.method;
  if (user.role === "student") {
    if (path === "/lab/links" && method === "POST") return saveLinks(env, user, body, ctx);
    if (path === "/lab/probe" && method === "POST") return probeOnly(env, user, body);
    if (path === "/lab/file" && method === "GET") return ownFile(env, user, url);
  }
  if (user.role === "teacher") {
    if (path === "/admin/submissions" && method === "GET") return list(env, url);
    if (path === "/admin/submission" && method === "GET") return teacherFile(env, url);
    if (path === "/admin/submit-links" && method === "POST") return teacherLinks(env, user, body, ctx);
    if (path === "/admin/submissions.csv" && method === "GET") return exportCsv(env, url);
  }
  return null;
}
