// 課堂系統共用小工具：JSON 回應、cookie、亂數 token、雜湊、操作紀錄。

export const DAY = 86400e3;

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
export const fail = (status, code, message) => json({ error: code, message }, status);

export function redirect(location, headers = {}) {
  return new Response(null, { status: 302, headers: { location, "cache-control": "no-store", ...headers } });
}

export function cookies(request) {
  const out = {};
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// maxAge 為 null 時是瀏覽器 session cookie（關閉瀏覽器即失效，教室電腦用）。
export function setCookie(name, value, maxAge) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax${maxAge === null ? "" : `; Max-Age=${maxAge}`}`;
}

export function randomToken() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256(text) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export async function log(env, actor, action, { course = null, sid = null, detail = null } = {}) {
  await env.CLASS_DB.prepare(
    "INSERT INTO events (at, course, sid, actor, action, detail) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(Date.now(), course, sid, actor, action, detail).run();
}
