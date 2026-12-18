// 實驗室內部文件的回饋區：/api/lab/*
// 頁面是 staticrypt 加密的靜態頁（public/slides/lab/），解開後的 HTML 內嵌一把 token；這裡只比對 token 的 SHA-256，
// token 本身不在 repo 裡（repo 是公開的）。學生 token 可以讀寫該頁的回饋；管理 token（老師的清單頁與助理）可以讀全部、
// 以老師或助理的身分回覆、改狀態。照片存 R2（CLASS_FILES），文字存 D1（CLASS_DB），schema 見 migrations/0018。
import { fail, json, sha256 } from "../class/util.mjs";
import { sendMail } from "../class/mail.mjs";

const STUDENT_HASH = "a919440d205a5315f6aecc1ccd56e04423b70058372bd4579a189eed070e1f68";
const ADMIN_HASH = "f4b5693189599e12264f4b2974a3eb22b960a3d84f1b896642b7d07336a510c5";

const KINDS = { question: "提問", report: "回報", done: "完成一步", note: "其他" };
const PHOTO_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX_PHOTOS = 6;
const MAX_PHOTO_BYTES = 3e6;          // 頁面會先把照片縮到長邊 1600 px，通常 300 KB 上下
const MAX_REQUEST_BYTES = 16e6;
const MAX_PER_HOUR = 40;              // 全站每小時新增則數的上限，擋掉失控的重送
const SITE = "https://thermoacoustictw.org";

const clip = (v, n) => String(v ?? "").trim().slice(0, n);
const slug = (v) => (/^[a-z0-9][a-z0-9-]{0,79}$/.test(String(v ?? "")) ? String(v) : null);

async function roleOf(request, url) {
  const t = request.headers.get("x-lab-token") ?? url.searchParams.get("t") ?? "";
  if (!t || t.length > 200) return null;
  const h = await sha256(t);
  return h === ADMIN_HASH ? "admin" : h === STUDENT_HASH ? "student" : null;
}

function shape(row, replies) {
  let photos = [];
  try { photos = JSON.parse(row.photos ?? "[]"); } catch {}
  return {
    id: row.id, at: row.created_at, page: row.page, section: row.section, sectionTitle: row.section_title,
    kind: row.kind, author: row.author, body: row.body, nas: row.nas_files, ai: row.ai_answer,
    photos: photos.map((p) => ({ n: p.n, size: p.size })), status: row.status,
    replies: replies.filter((r) => r.feedback_id === row.id).map((r) => ({ at: r.created_at, author: r.author, body: r.body })),
  };
}

async function list(env, url, role) {
  const page = url.searchParams.get("page");
  let rows;
  if (page) {
    if (!slug(page)) return fail(400, "bad_page", "頁面代號不對。");
    rows = (await env.CLASS_DB.prepare("SELECT * FROM lab_feedback WHERE page = ? ORDER BY created_at DESC LIMIT 200").bind(page).all()).results;
  } else {
    if (role !== "admin") return fail(403, "forbidden", "要指定頁面。");
    rows = (await env.CLASS_DB.prepare("SELECT * FROM lab_feedback ORDER BY created_at DESC LIMIT 500").all()).results;
  }
  let replies = [];
  if (rows.length) {
    const ids = rows.map((r) => r.id);
    replies = (await env.CLASS_DB.prepare(
      `SELECT * FROM lab_feedback_replies WHERE feedback_id IN (${ids.map(() => "?").join(",")}) ORDER BY created_at`,
    ).bind(...ids).all()).results;
  }
  return json({ items: rows.map((r) => shape(r, replies)), now: Date.now() });
}

// 新的提問與回報寄一封通知給老師（課堂系統連接的 Gmail）；沒有連接或寄信失敗都不影響送出
function notify(ctx, env, row) {
  if (row.kind !== "question" && row.kind !== "report") return;
  const to = (env.TEACHER_EMAILS ?? "").split(",")[0]?.trim();
  if (!to) return;
  ctx.waitUntil((async () => {
    try {
      await sendMail(env, {
        to,
        subject: `[實驗室回饋區] ${KINDS[row.kind]}：${row.author || "未署名"}${row.section_title ? "（" + row.section_title + "）" : ""}`,
        text: [
          `類型：${KINDS[row.kind]}${row.kind === "report" ? "（學生停下來等回覆）" : ""}`,
          `頁面：${SITE}/slides/lab/${row.page}${row.section ? "#" + row.section : ""}`,
          row.section_title ? `章節：${row.section_title}` : null,
          `姓名：${row.author || "未署名"}`,
          "",
          row.body,
          row.nas_files ? `\nNAS 檔名：${row.nas_files}` : null,
          row.ai_answer ? `\n學生照著做的 AI 回答：\n${row.ai_answer}` : null,
          row.nphotos ? `\n附了 ${row.nphotos} 張照片，請到清單頁看：${SITE}/slides/lab/feedback-admin` : null,
        ].filter((x) => x !== null).join("\n"),
      });
    } catch {}
  })());
}

async function create(request, env, ctx) {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_REQUEST_BYTES) return fail(413, "too_large", "一次送出的照片太大，請少傳幾張。");
  const form = await request.formData().catch(() => null);
  if (!form) return fail(400, "bad_form", "表單讀不到，請再送一次。");
  const page = slug(form.get("page"));
  const kind = String(form.get("kind") ?? "");
  const body = clip(form.get("body"), 4000);
  if (!page) return fail(400, "bad_page", "頁面代號不對。");
  if (!KINDS[kind]) return fail(400, "bad_kind", "請選一個類型。");
  if (!body) return fail(400, "empty", "請寫下內容。");
  const files = form.getAll("photo").filter((f) => f && typeof f === "object" && "arrayBuffer" in f && f.size > 0);
  if (files.length > MAX_PHOTOS) return fail(400, "too_many", `一次最多 ${MAX_PHOTOS} 張照片。`);
  for (const f of files) {
    if (!PHOTO_TYPES[f.type]) return fail(400, "bad_photo", "照片只收 JPEG、PNG、WebP。");
    if (f.size > MAX_PHOTO_BYTES) return fail(413, "photo_large", "有一張照片超過 3 MB。");
  }
  if (files.length && !env.CLASS_FILES) return fail(503, "no_storage", "照片儲存區還沒開通，請先只送文字。");
  const now = Date.now();
  const recent = await env.CLASS_DB.prepare("SELECT COUNT(*) AS n FROM lab_feedback WHERE created_at > ?").bind(now - 3600e3).first();
  if ((recent?.n ?? 0) >= MAX_PER_HOUR) return fail(429, "busy", "這一小時送出的則數太多，請稍後再送，或直接找老師。");

  const row = {
    page, kind, body,
    section: slug(form.get("section")) ?? (clip(form.get("section"), 80).replace(/[^A-Za-z0-9_-]/g, "") || null),
    section_title: clip(form.get("sectionTitle"), 200) || null,
    author: clip(form.get("author"), 40) || null,
    nas_files: clip(form.get("nas"), 1000) || null,
    ai_answer: clip(form.get("ai"), 6000) || null,
  };
  const ins = await env.CLASS_DB.prepare(
    `INSERT INTO lab_feedback (created_at, page, section, section_title, kind, author, body, nas_files, ai_answer)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(now, row.page, row.section, row.section_title, row.kind, row.author, row.body, row.nas_files, row.ai_answer).run();
  const id = ins.meta.last_row_id;
  const photos = [];
  for (const [i, f] of files.entries()) {
    const key = `labfb/${id}/${i + 1}.${PHOTO_TYPES[f.type]}`;
    await env.CLASS_FILES.put(key, await f.arrayBuffer(), { httpMetadata: { contentType: f.type } });
    photos.push({ n: i + 1, key, type: f.type, size: f.size });
  }
  if (photos.length) await env.CLASS_DB.prepare("UPDATE lab_feedback SET photos = ? WHERE id = ?").bind(JSON.stringify(photos), id).run();
  notify(ctx, env, { ...row, nphotos: photos.length });
  return json({ ok: true, id, photos: photos.length });
}

async function reply(request, env, role) {
  const b = await request.json().catch(() => null);
  const id = Number(b?.id);
  const body = clip(b?.body, 4000);
  if (!Number.isInteger(id) || !body) return fail(400, "bad_reply", "請寫下回覆內容。");
  const row = await env.CLASS_DB.prepare("SELECT id FROM lab_feedback WHERE id = ?").bind(id).first();
  if (!row) return fail(404, "not_found", "找不到這一則。");
  const author = role === "admin" ? (b.author === "assistant" ? "assistant" : "teacher") : "student";
  await env.CLASS_DB.prepare("INSERT INTO lab_feedback_replies (feedback_id, created_at, author, body) VALUES (?, ?, ?, ?)")
    .bind(id, Date.now(), author, body).run();
  // 老師或助理回覆後標成已回覆；學生再追問就重新打開
  const status = role === "admin" ? (["open", "answered", "closed"].includes(b.status) ? b.status : "answered") : "open";
  await env.CLASS_DB.prepare("UPDATE lab_feedback SET status = ? WHERE id = ?").bind(status, id).run();
  return json({ ok: true, status });
}

async function setStatus(request, env) {
  const b = await request.json().catch(() => null);
  const id = Number(b?.id);
  if (!Number.isInteger(id) || !["open", "answered", "closed"].includes(b?.status)) return fail(400, "bad_status", "狀態不對。");
  await env.CLASS_DB.prepare("UPDATE lab_feedback SET status = ? WHERE id = ?").bind(b.status, id).run();
  return json({ ok: true });
}

async function photo(env, url) {
  const id = Number(url.searchParams.get("id")), n = Number(url.searchParams.get("n"));
  const row = Number.isInteger(id) ? await env.CLASS_DB.prepare("SELECT photos FROM lab_feedback WHERE id = ?").bind(id).first() : null;
  let p = null;
  try { p = JSON.parse(row?.photos ?? "[]").find((x) => x.n === n); } catch {}
  const obj = p && env.CLASS_FILES ? await env.CLASS_FILES.get(p.key) : null;
  if (!obj) return fail(404, "not_found", "找不到這張照片。");
  return new Response(obj.body, { headers: { "content-type": p.type, "cache-control": "private, max-age=86400" } });
}

export async function handleLabApi(request, env, url, ctx) {
  const path = url.pathname.slice("/api/lab".length), method = request.method;
  const role = await roleOf(request, url);
  if (!role) return fail(401, "unauthorized", "請從實驗室的頁面進來。");
  try {
    if (path === "/feedback" && method === "GET") return await list(env, url, role);
    if (path === "/feedback" && method === "POST") return await create(request, env, ctx);
    if (path === "/reply" && method === "POST") return await reply(request, env, role);
    if (path === "/photo" && method === "GET") return await photo(env, url);
    if (path === "/status" && method === "POST" && role === "admin") return await setStatus(request, env);
  } catch (e) {
    return fail(500, "server_error", "伺服器出錯了，請再試一次；還是不行就直接找老師。");
  }
  return fail(404, "not_found", "沒有這個功能。");
}
