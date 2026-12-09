// 題目指定參數是純文字算式（例：「釋放高度 h₀ = 100 + 25 = 125 cm」，CSV 與後台也用同一份文字）。
// mathify() 把其中的數學部分（符號、等號後的算式）交給 KaTeX 排版，其餘文字照原樣；回傳 HTML。
// KaTeX 還沒載入時先回傳純文字，並記下 mathify.missed，頁面可在 window load 後重畫一次。
(function () {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  // 一段數學 = [符號] [算式] (=|≈) 算式 [(=|≈) 算式…]，或單獨出現的符號；中間夾中文（「取整」）就斷成兩段
  const SYM = "h₀|Δt|θ";
  const TERM = "(?:floor\\([^)]*\\)|\\d+(?:\\.\\d+)?(?:°C?)?)";
  const EXPR = `${TERM}(?:\\s*[+×÷−]\\s*${TERM})*`;
  const RUN = new RegExp(`(?:(?:${SYM}|\\b[A-Za-z])\\s*)?(?:${EXPR}\\s*)?[=≈]\\s*${EXPR}(?:\\s*[=≈]\\s*${EXPR})*|${SYM}|(?<![A-Za-z])r(?![A-Za-z])`, "g");
  const tex = (s) => s
    .replace(/floor\(([^)]*)\)/g, "\\lfloor $1 \\rfloor")
    .replace(/h₀/g, "h_0").replace(/Δt/g, "\\Delta t").replace(/θ/g, "\\theta ")
    .replace(/×/g, "\\times ").replace(/÷/g, "\\div ").replace(/≈/g, "\\approx ").replace(/−/g, "-")
    .replace(/°C/g, "^\\circ\\text{C}").replace(/°/g, "^\\circ ");
  const render = (t) => window.katex.renderToString(t, { throwOnError: true, output: "html" });
  function mathify(text) {
    text = String(text ?? "");
    if (!window.katex) { mathify.missed = true; return esc(text); }
    let out = "", i = 0;
    for (const m of text.matchAll(RUN)) {
      out += esc(text.slice(i, m.index));
      try { out += render(tex(m[0])); } catch { out += esc(m[0]); }
      i = m.index + m[0].length;
    }
    return out + esc(text.slice(i));
  }
  mathify.tex = (t) => { if (!window.katex) { mathify.missed = true; return esc(t); } try { return render(t); } catch { return esc(t); } };
  mathify._tex = tex; mathify._RUN = RUN;
  window.mathify = mathify;
})();
