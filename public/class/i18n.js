// 課堂系統中英切換。語言來自 ?lang=en|zh 或上次的選擇（localStorage），預設中文。
// 放在 <head> 同步載入，畫面出現前就決定語言；頁面用 L(中文, 英文) 產生動態文字，靜態文字用 .l-zh / .l-en。
(() => {
  let lang = "zh";
  try { lang = localStorage.getItem("cls_lang") === "en" ? "en" : "zh"; } catch {}
  const q = new URLSearchParams(location.search).get("lang");
  if (q === "en" || q === "zh") {
    lang = q;
    try { localStorage.setItem("cls_lang", q); } catch {}
  }
  const root = document.documentElement;
  root.lang = lang === "en" ? "en" : "zh-Hant";
  root.classList.toggle("en", lang === "en");
  window.LANG = lang;
  window.L = (zh, en) => (lang === "en" ? en : zh);

  // 伺服器回傳的錯誤訊息是中文，英文模式在這裡對照翻譯；沒有對照的照原文顯示
  const MSG = {
    "你不在這門課的名單中。": "You are not on this course's roster.",
    "沒有這個題目。": "No such topic.",
    "第一階段是填志願，第二階段開始時依分配順位分配題目。": "Phase 1 is for listing preferences. Topics are assigned by priority order when phase 2 starts.",
    "選題尚未開放。": "Topic selection is not open yet.",
    "選題已截止，不能再選題或換題。": "Topic selection has closed; topics can no longer be picked or changed.",
    "這題剛好額滿了，請換一題。": "This topic just filled up. Please choose another one.",
    "目前不能取消，請聯絡老師。": "You cannot cancel now. Please contact the instructor.",
    "填志願只開放期中考不及格的同學。": "Only students who scored below 60 on the midterm can list preferences.",
    "現在不是填志願的時間。": "Preferences are not open now.",
    "志願不能重複。": "Each preference must be a different topic.",
    "請輸入數字。": "Please enter a number.",
    "請先登入。": "Please sign in first.",
    "來源不符。": "Request origin mismatch.",
    "目前沒有進行中的點名。": "No roll call is in progress.",
    "目前沒有進行中的點名。點名已結束的話，請下課找老師補簽。": "No roll call is in progress. If it has already ended, see the instructor after class.",
    "現場碼不對或已過期，請輸入螢幕上「目前」的 4 位數。": "Wrong or expired code. Enter the 4 digits shown on the screen right now.",
    "現場碼錯太多次，這次請直接找老師補簽。": "Too many wrong codes. Please see the instructor to be marked present.",
    "老師已把你這次標記為缺席，有問題請直接找老師。": "The instructor has marked you absent for this session. Please talk to the instructor if this is wrong.",
    "這支手機這堂課已經幫另一位同學簽到過了。請用自己的手機簽到，或下課找老師。": "This phone has already checked in another student for this class. Use your own phone, or see the instructor after class.",
    "這支手機這堂課已經幫另一位同學簽到過了。": "This phone has already checked in another student for this class.",
    "繳交功能尚未開通，請稍後再試，或照說明頁用 Email 繳交。": "Online submission is not available yet. Please try again later, or submit by email as described in the lab assignment guide.",
    "你還沒有登記題目，請先選題再繳交。": "You have not registered a topic. Pick a topic before submitting.",
    "繳交尚未開放。": "Submission is not open yet.",
    "已超過繳交期限，無法再上傳或修改。有特殊狀況請聯絡老師。": "The deadline has passed; you can no longer upload or edit. Contact the instructor if you have special circumstances.",
    "這不是 zip 壓縮檔（或檔案是空的）。請把整個資料夾壓縮成 .zip 再上傳。": "This is not a zip file (or it is empty). Compress the whole folder into a .zip and upload again.",
    "壓縮檔損毀，讀不到檔案清單。請重新壓縮後再上傳。": "The zip file is damaged and its file list cannot be read. Compress it again and re-upload.",
    "壓縮檔設了密碼，老師打不開。請不加密碼重新壓縮。": "The zip file is password-protected and cannot be opened. Compress it again without a password.",
    "壓縮檔裡沒有 PDF。請先用 XeLaTeX 編譯報告，連同編譯出的 PDF 一起壓縮。": "There is no PDF in the zip. Compile your report with XeLaTeX and include the PDF.",
    "壓縮檔裡沒有 .tex 檔。請把整個報告資料夾（含 LaTeX 原始檔）一起壓縮。": "There is no .tex file in the zip. Compress the whole report folder, including the LaTeX source.",
    "只收 .zip 壓縮檔（不收 .rar、.7z）。": "Only .zip files are accepted (not .rar or .7z).",
    "請選擇要上傳的 zip 檔。": "Choose a zip file to upload.",
    "上傳的資料格式不對，請重新整理頁面再試一次。": "The upload was malformed. Reload the page and try again.",
    "影片連結太長。": "The video link is too long.",
    "影片連結要是 https:// 開頭的網址。": "Video links must be web addresses starting with https://.",
    "你還沒有上傳檔案。": "You have not uploaded a file yet.",
  };
  // 中英並列的頁面用：不論目前語言，取伺服器訊息的英文（沒有對照則空字串）
  window.trMsgEn = (m) => {
    const max = /^最多填 (\d+) 個志願。$/.exec(m ?? "");
    return MSG[m] ?? (max ? `You can list at most ${max[1]} preferences.` : "");
  };
  window.trMsg = (m) => {
    if (lang !== "en" || !m) return m;
    const max = /^最多填 (\d+) 個志願。$/.exec(m);
    return MSG[m] ?? (max ? `You can list at most ${max[1]} preferences.` : m);
  };

  // 星期與日期：中文 12/7（一）00:00，英文 Dec 7 (Mon) 00:00；一律台灣時間
  window.fmtTW = (ms) => {
    if (!ms) return L("未定", "TBA");
    const d = new Date(ms + 8 * 3600e3);
    const hm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
    return lang === "en"
      ? `${"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[d.getUTCMonth()]} ${d.getUTCDate()} (${"Sun Mon Tue Wed Thu Fri Sat".split(" ")[d.getUTCDay()]}) ${hm}`
      : `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${"日一二三四五六"[d.getUTCDay()]}）${hm}`;
  };

  // 標題列右側加切換按鈕（和登入者名稱放在一起）
  document.addEventListener("DOMContentLoaded", () => {
    const bar = document.querySelector(".top .wrap");
    if (!bar) return;
    const tools = document.createElement("div");
    tools.className = "tools";
    const who = bar.querySelector(".who");
    if (who) tools.append(who);
    const b = document.createElement("button");
    b.className = "btn sm";
    b.id = "lang";
    b.textContent = lang === "en" ? "中文" : "English";
    b.lang = lang === "en" ? "zh-Hant" : "en";
    b.onclick = () => {
      const next = lang === "en" ? "zh" : "en";
      try { localStorage.setItem("cls_lang", next); } catch {}
      const u = new URL(location.href);
      u.searchParams.set("lang", next);
      location.replace(u);
    };
    tools.append(b);
    bar.append(tools);
  });
})();
