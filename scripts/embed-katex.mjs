#!/usr/bin/env node
// 把 KaTeX 內嵌進單檔 HTML（reveal.js 的實驗作業說明頁等），讓內文的 $…$／$$…$$ 用 KaTeX 排版。
// 內嵌的是 CSS（字型轉成 data URI）＋ katex.min.js ＋ auto-render，檔案仍是單一 HTML，離線（USB）也能開。
// 可重複執行：已有 <!-- KATEX:BEGIN -->…<!-- KATEX:END --> 區塊會被換新。
// 區塊插在含 Reveal.initialize 的 <script> 之前（先排好數學式再讓 reveal 量版面）；沒有 reveal 就插在 </body> 前。
// SVG、<code>、<pre>、<script>、<style> 內的文字不處理。要顯示錢字號請寫成「元」或全形＄。
//   node scripts/embed-katex.mjs <檔案.html> [更多檔案…]
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dist = resolve(dirname(fileURLToPath(import.meta.url)), "../node_modules/katex/dist");
// 只留 woff2，並轉成 data URI
const css = readFileSync(`${dist}/katex.min.css`, "utf8").replace(
  /src:url\(fonts\/([\w-]+\.woff2)\) format\("woff2"\)(?:,url\([^)]*\) format\("[^"]*"\))*/g,
  (_, f) => `src:url(data:font/woff2;base64,${readFileSync(`${dist}/fonts/${f}`).toString("base64")}) format("woff2")`,
);
if (css.includes("url(fonts/")) throw new Error("katex.min.css 的字型路徑格式變了，請更新這支腳本");
const safe = (js) => js.replace(/<\/script/gi, "<\\/script");
const block = `<!-- KATEX:BEGIN（由 scripts/embed-katex.mjs 產生，勿手改） -->
<style>${css}
.katex { font-size: 1.1em; }
/* 投影片自己的 .accent（紅字）會誤中 KaTeX 重音符號（\\dot、\\hat…）用的 .accent */
.katex .accent.accent { color: inherit; }</style>
<script>${safe(readFileSync(`${dist}/katex.min.js`, "utf8"))}</script>
<script>${safe(readFileSync(`${dist}/contrib/auto-render.min.js`, "utf8"))}</script>
<script>
renderMathInElement(document.body, {
  delimiters: [{ left: "$$", right: "$$", display: true }, { left: "$", right: "$", display: false }],
  ignoredTags: ["script", "noscript", "style", "textarea", "pre", "code", "option", "svg"],
  macros: { "\\\\vect": "\\\\mathbf{#1}" },
  throwOnError: false,
});
</script>
<!-- KATEX:END -->
`;
for (const f of process.argv.slice(2)) {
  let html = readFileSync(f, "utf8").replace(/<!-- KATEX:BEGIN[\s\S]*?<!-- KATEX:END -->\n?/, "");
  const init = html.indexOf("Reveal.initialize");
  const at = init >= 0 ? html.lastIndexOf("<script", init) : html.lastIndexOf("</body>");
  if (at < 0) throw new Error(`${f}：找不到插入位置`);
  html = html.slice(0, at) + block + html.slice(at);
  writeFileSync(f, html);
  console.log(`✓ ${f}（${(html.length / 1e6).toFixed(2)} MB，KaTeX 區塊 ${(block.length / 1e3).toFixed(0)} KB）`);
}
