// 繳交通知信：繳交成功後以老師的學校 Google 帳號經 Gmail API 寄給學生（寄件人就是老師本人，寄件備份留在老師的 Gmail）。
// 老師在後台按「連接 Gmail」授權一次（只要 gmail.send，不能讀信），refresh token 以 MAIL_KEY（wrangler secret）
// AES-GCM 加密後存 D1 mail_auth。沒有 MAIL_KEY 或還沒授權時不寄信，其餘功能照常；寄信失敗只記 events，不影響繳交。
import { fail, json, log } from "./util.mjs";

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.send";
const LINKS_ONLY_GAP = 10 * 60e3;   // 只改影片連結時，同一位同學 10 分鐘內最多寄一封
const SITE = "https://thermoacoustictw.org";

// ---------- refresh token 加解密 ----------

async function aesKey(env) {
  if (!/^[0-9a-f]{64}$/.test(env.MAIL_KEY ?? "")) return null;
  const raw = Uint8Array.from(env.MAIL_KEY.match(/../g), (h) => parseInt(h, 16));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function seal(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(env), new TextEncoder().encode(text)));
  return `${b64(iv)}.${b64(ct)}`;
}

async function open(env, sealed) {
  const [iv, ct] = sealed.split(".");
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await aesKey(env), unb64(ct)));
}

// ---------- 授權 ----------

// api.mjs 的 OAuth callback 在 mode = "mail" 時呼叫：用授權碼換 refresh token 並存起來
export async function saveMailAuth(env, tokens, email) {
  if (!(await aesKey(env))) throw new Error("伺服器沒有設定 MAIL_KEY。");
  if (!tokens.refresh_token) throw new Error("Google 沒有回傳 refresh token，請到 Google 帳戶的「第三方存取權」移除這個應用程式後再連接一次。");
  if (!String(tokens.scope ?? "").includes(GMAIL_SCOPE)) throw new Error("授權時沒有勾選「傳送電子郵件」的權限。");
  await env.CLASS_DB.prepare(
    `INSERT INTO mail_auth (email, token_enc, connected_at, last_error) VALUES (?1, ?2, ?3, NULL)
     ON CONFLICT (email) DO UPDATE SET token_enc = ?2, connected_at = ?3, last_error = NULL`,
  ).bind(email, await seal(env, tokens.refresh_token), Date.now()).run();
}

let cached = null;   // { email, token, exp }：同一個 isolate 內重用 access token

async function accessToken(env) {
  const row = await env.CLASS_DB.prepare("SELECT email, token_enc FROM mail_auth ORDER BY connected_at DESC LIMIT 1").first();
  if (!row) return null;
  if (cached && cached.email === row.email && cached.exp > Date.now() + 60e3) return cached;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: await open(env, row.token_enc), grant_type: "refresh_token",
    }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Gmail 授權失效（${d.error ?? res.status}），請到後台重新連接 Gmail。`);
  cached = { email: row.email, token: d.access_token, exp: Date.now() + (d.expires_in ?? 3600) * 1000 };
  return cached;
}

// ---------- 組信與寄送 ----------

const b64utf8 = (s) => b64(new TextEncoder().encode(s));
const header = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64utf8(s)}?=`);

async function send(env, { to, subject, text }) {
  const t = await accessToken(env);
  if (!t) return { skipped: "Gmail 尚未連接" };
  const body = b64utf8(text).replace(/.{76}/g, "$&\r\n");
  const raw = [
    `From: ${header("許書涵（課堂系統）")} <${t.email}>`,
    `To: ${to}`,
    `Subject: ${header(subject)}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    body,
  ].join("\r\n");
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { authorization: `Bearer ${t.token}`, "content-type": "application/json" },
    body: JSON.stringify({ raw: b64utf8(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") }),
  });
  if (!res.ok) {
    const d = await res.json().catch(() => ({}));
    throw new Error(`Gmail 寄信失敗（${res.status} ${d.error?.message ?? ""}）`);
  }
  await env.CLASS_DB.prepare("UPDATE mail_auth SET last_ok_at = ?, last_error = NULL WHERE email = ?").bind(Date.now(), t.email).run();
  return { sent: true };
}

const fmtTime = (ms) => {
  const d = new Date(ms + 8 * 3600e3);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())}（${"日一二三四五六"[d.getUTCDay()]}）${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};
const size = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);

// 學生的收件地址：最近一次登入用的學校帳號；沒有登入紀錄時用 t學號@ntut.org.tw
async function studentEmail(env, sid) {
  const row = await env.CLASS_DB.prepare("SELECT actor FROM events WHERE sid = ? AND action = 'login' ORDER BY at DESC LIMIT 1").bind(sid).first();
  return row?.actor && row.actor.includes("@") ? row.actor : `t${sid}@ntut.org.tw`;
}

// kind：upload（學生上傳）、links（學生只改連結）、teacher-upload、teacher-links
export async function sendReceipt(env, { course, sid, kind, title }) {
  try {
    const s = await env.CLASS_DB.prepare(
      `SELECT s.*, r.name, c.name AS course_name, c.deadline_at FROM submissions s
         JOIN roster r ON r.course = s.course AND r.sid = s.sid JOIN courses c ON c.slug = s.course
        WHERE s.course = ? AND s.sid = ?`,
    ).bind(course, sid).first();
    if (!s) return;
    if (kind.endsWith("links") && s.mailed_at && Date.now() - s.mailed_at < LINKS_ONLY_GAP) return;
    const check = (c) => {
      const v = c ? JSON.parse(c) : null;
      return !v ? "" : v.s === "bad" ? `（系統試開：別人打不開。${v.note}）` : v.s === "ok" ? "（系統試開：別人打得開）" : "（系統暫時無法確認，請自己用無痕視窗開開看）";
    };
    const bad = [s.exp_check, s.self_check].some((c) => c && JSON.parse(c).s === "bad");
    const missing = [!s.file_key && "壓縮檔", !s.video_exp && "實驗影片", !s.video_self && "自述影片"].filter(Boolean);
    const status = missing.length ? `還缺${missing.join("、")}。三項都要在期限前交齊，缺任何一項不予評分。`
      : bad ? "三項都填了，但有影片連結別人打不開，請改好分享設定後再按一次「只儲存影片連結」。"
      : "三項都已繳交。期限前仍可重新上傳或修改連結，以最後一次為準。";
    const lines = [
      `${s.name} 同學你好：`,
      "",
      `課堂系統已收到你的${s.course_name}實驗作業${kind.startsWith("teacher") ? "（這次由老師代為處理）" : ""}，目前的繳交內容如下，以最後一次為準。`,
      "",
      `題號：${s.topic ?? "未登記"}${title ? ` ${title}` : ""}`,
      s.file_key ? `壓縮檔：${s.filename}（${size(s.size)}，第 ${s.uploads} 次上傳，${fmtTime(s.uploaded_at)}）` : "壓縮檔：尚未上傳",
      ...(s.file_key ? [`檔案指紋（SHA-256）：${s.sha256}`] : []),
      `實驗影片：${s.video_exp ? s.video_exp + check(s.exp_check) : "未填"}`,
      `自述影片：${s.video_self ? s.video_self + check(s.self_check) : "未填"}`,
      "",
      `狀態：${status}`,
      `繳交期限：${fmtTime(s.deadline_at)}`,
      `繳交頁面：${SITE}/class/`,
      "",
      "這封信由課堂系統自動寄出，可留存作為繳交紀錄。有問題直接回覆這封信。",
      "",
      "許書涵",
      "",
      "—",
      `Submission notice for ${s.sid}: zip ${s.file_key ? `${s.filename} (${size(s.size)}, upload #${s.uploads})` : "not uploaded"}; ` +
        `experiment video ${s.video_exp ? "provided" : "missing"}; self-explanation video ${s.video_self ? "provided" : "missing"}. ` +
        `All three are required by the deadline. Details: ${SITE}/class/`,
    ];
    const r = await send(env, {
      to: await studentEmail(env, sid),
      subject: `【${s.course_name}實驗作業】${missing.length ? `繳交通知 ${s.sid}（還缺${missing.join("、")}）` : `繳交成功通知 ${s.sid}`}`,
      text: lines.join("\r\n"),
    });
    if (r.sent) {
      await env.CLASS_DB.prepare("UPDATE submissions SET mailed_at = ? WHERE course = ? AND sid = ?").bind(Date.now(), course, sid).run();
      await log(env, "system", "mail-receipt", { course, sid, detail: kind });
    }
  } catch (e) {
    await env.CLASS_DB.prepare("UPDATE mail_auth SET last_error = ?").bind(String(e.message).slice(0, 300)).run().catch(() => {});
    await log(env, "system", "mail-fail", { course, sid, detail: String(e.message).slice(0, 300) }).catch(() => {});
  }
}

// ---------- 後台 ----------

export async function mailStatus(env) {
  const row = await env.CLASS_DB.prepare("SELECT email, connected_at, last_ok_at, last_error FROM mail_auth ORDER BY connected_at DESC LIMIT 1").first();
  return { configured: Boolean(await aesKey(env)), ...(row ?? {}) };
}

export async function handleMail(request, env, url, user, body, path) {
  if (user.role !== "teacher") return null;
  if (path === "/admin/mail" && request.method === "GET") return json(await mailStatus(env));
  if (path === "/admin/mail/test" && request.method === "POST") {
    try {
      const r = await send(env, {
        to: user.email,
        subject: "【課堂系統】Gmail 寄信測試",
        text: `這是課堂系統的寄信測試，寄出時間 ${fmtTime(Date.now())}。收到這封信，表示繳交通知信可以正常寄出。`,
      });
      if (r.skipped) return fail(409, "no-mail", "還沒連接 Gmail。");
      return json({ ok: true, to: user.email });
    } catch (e) {
      await env.CLASS_DB.prepare("UPDATE mail_auth SET last_error = ?").bind(String(e.message).slice(0, 300)).run();
      return fail(502, "mail-fail", e.message);
    }
  }
  if (path === "/admin/mail/disconnect" && request.method === "POST") {
    await env.CLASS_DB.prepare("DELETE FROM mail_auth").run();
    cached = null;
    await log(env, user.email, "mail-disconnect", {});
    return json({ ok: true });
  }
  return null;
}
