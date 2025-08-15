(function () {
  /* ========== DOM ========== */
  const fileInput = document.getElementById("fileInput");
  const categoryScreen = document.getElementById("categoryScreen");
  const categoryList = document.getElementById("categoryList");
  const homeBtn = document.getElementById("homeBtn");
  const restartBtn = document.getElementById("restartBtn");

  const quizCard = document.getElementById("quizCard");
  const crumbs = document.getElementById("crumbs");
  const qIndex = document.getElementById("qIndex");
  const contextBox = document.getElementById("contextBox");
  const promptBox = document.getElementById("promptBox");
  const answersWrap = document.getElementById("answers");
  const feedback = document.getElementById("feedback");
  const prevBtn = document.getElementById("prevBtn");
  const nextBtn = document.getElementById("nextBtn");
  const exitBtn = document.getElementById("exitBtn");

  const pFill = document.getElementById("pFill");
  const pText = document.getElementById("pText");

  const resultCard = document.getElementById("resultCard");
  const statCorrect = document.getElementById("statCorrect");
  const statWrong = document.getElementById("statWrong");
  const statAccuracy = document.getElementById("statAccuracy");

  /* ========== STATE ========== */
  const AUTO_DELAY_MS = 800;
  const DEFAULT_CAT = "Word in Context - Part 1";

  let bank = [];                    // toàn bộ câu hỏi (bundle + import)
  let baseBank = [];                // chỉ bộ mặc định (để khử trùng lặp khi lưu)
  let currentSet = [];              // mảng câu đang làm
  let currentSetIdxs = [];          // các chỉ số tương ứng trong bank
  let currentCatName = "";
  let idx = 0;
  let correctCount = 0;
  let locked = false;
  let answered = new Map();         // Map<idx, {choice, correct}>
  let reviewMode = false;

  /* ========== USER & STORAGE KEYS ========== */
  const STORAGE_NS = "quizProgress_v4"; // nâng version để tránh xung đột bản cũ
  let USER_ID = localStorage.getItem("quizUserId") || "";

  function ensureUser() {
    if (!USER_ID) {
      USER_ID = (prompt("Nhập tên người dùng (ví dụ: Na, Huy,...)", "Khách") || "Khách").trim();
      localStorage.setItem("quizUserId", USER_ID);
    }
  }
  const catKey = (cat) => `${STORAGE_NS}:${USER_ID}:${cat}`;

  function saveCategoryProgress() {
    if (!currentSetIdxs.length || !currentCatName) return;
    const payload = {
      user: USER_ID,
      timestamp: Date.now(),
      catName: currentCatName,
      idx,
      correctCount,
      answered: Array.from(answered.entries()),
      setIdxs: currentSetIdxs,
    };
    try { localStorage.setItem(catKey(currentCatName), JSON.stringify(payload)); } catch {}
  }
  function loadCategoryProgress(catName) {
    try {
      const raw = localStorage.getItem(catKey(catName));
      if (!raw) return null;
      return JSON.parse(raw);
    } catch { return null; }
  }
  function clearCategoryProgress(catName) {
    try { localStorage.removeItem(catKey(catName)); } catch {}
  }

  window.addEventListener("beforeunload", () => saveCategoryProgress());

  /* ========== HELPERS ========== */
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
  const letterFromIndex = (i) => ["A", "B", "C", "D"][i] || "";
  const show = (el) => el.classList.remove("hidden");
  const hide = (el) => el.classList.add("hidden");
  const escapeHTML = (str) =>
    String(str).replace(/[&<>\"']/g, (s) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[s]));

  function setProgress() {
    const total = currentSet.length;
    const done = clamp(idx + 1, 0, total);
    pText.textContent = `${done}/${total}`;
    pFill.style.width = (total ? (done / total) * 100 : 0) + "%";
    qIndex.textContent = `${done}/${total}`;
  }

  // Nếu dữ liệu kiểu cũ: question chứa cả đoạn văn + câu hỏi
  function splitQuestionText(qstr = "") {
    const marker = /Which choice completes the text with the most logical and precise word or phrase\?/i;
    const parts = String(qstr).split(marker);
    return {
      context: (parts[0] || "").trim(),
      prompt:
        "Which choice completes the text with the most logical and precise word or phrase?",
    };
  }

  const ensureCategory = (items) =>
    items
      .map((q) => (q ? { ...q, category: q.category || DEFAULT_CAT } : q))
      .filter(Boolean);

  // chữ ký duy nhất cho câu hỏi (để khử trùng lặp)
  function makeSig(q) {
    const base = (q.context || q.question || "").trim().toLowerCase();
    const pr = (q.prompt || "").trim().toLowerCase();
    const opts = (q.options || []).map((s) => String(s).trim().toLowerCase()).join("|");
    return `${base}|${pr}|${opts}`;
  }
  function dedupeBank(list) {
    const seen = new Set();
    const out = [];
    for (const q of list) {
      const sig = makeSig(q);
      if (!seen.has(sig)) { seen.add(sig); out.push(q); }
    }
    return out;
  }

  /* ========== NORMALIZE DATA ========== */

  // Chuẩn hoá đáp án về index 0..3; hỗ trợ: 0–3, 1–4, 'A'..'D', hoặc chuỗi nội dung
  function normalizeCorrect(correct, options = []) {
    if (typeof correct === "number") {
      return clamp(correct >= 1 && correct <= 4 ? correct - 1 : correct, 0, 3);
    }
    const s = String(correct || "").trim();
    if (/^[0-3]$/.test(s)) return parseInt(s, 10);
    if (/^[1-4]$/.test(s)) return parseInt(s, 10) - 1;
    const map = { A: 0, B: 1, C: 2, D: 3 };
    if (map[s.toUpperCase()] !== undefined) return map[s.toUpperCase()];
    // chuỗi nội dung
    const i = options.findIndex((opt) => String(opt).trim() === s);
    return i >= 0 ? i : 0;
  }

  // Hỗ trợ format mới (context+prompt+options+answer) và cũ (question + A/B/C/D + correct)
  function normalizeRow(obj) {
    if (!obj) return null;

    const q = String(obj.question || obj.Question || "").trim();
    const context = obj.context ?? obj.Context ?? "";
    const prompt =
      obj.prompt ??
      obj.Prompt ??
      "Which choice completes the text with the most logical and precise word or phrase?";

    const A = obj.A ?? obj.a ?? obj.options?.[0];
    const B = obj.B ?? obj.b ?? obj.options?.[1];
    const C = obj.C ?? obj.c ?? obj.options?.[2];
    const D = obj.D ?? obj.d ?? obj.options?.[3];
    const options = [A, B, C, D].map((v) => (v === undefined ? "" : String(v)));

    if (options.filter(Boolean).length < 2) return null;

    const rawCorrect = obj.correct ?? obj.Correct ?? obj.answer ?? obj.Answer;
    const correct = normalizeCorrect(rawCorrect, options);

    return {
      question: q, // có thể rỗng nếu dùng context/prompt
      context,
      prompt,
      options,
      correct,
      category: obj.category || obj.Category || DEFAULT_CAT,
    };
  }

  function parseCSV(text) {
    const rows = [];
    let i = 0, field = "", row = [], inQuotes = false;
    while (i <= text.length) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 2; continue; }
        if (ch === '"') { inQuotes = false; i++; continue; }
        if (ch === undefined) { row.push(field); rows.push(row); break; }
        field += ch; i++; continue;
      }
      if (ch === '"') { inQuotes = true; i++; continue; }
      if (ch === "," || ch === ";") { row.push(field); field = ""; i++; continue; }
      if (ch === "\n" || ch === "\r" || ch === undefined) {
        row.push(field); field = "";
        if (row.some((c) => c !== "")) rows.push(row);
        row = []; i++; continue;
      }
      field += ch; i++;
    }
    if (!rows.length) return [];
    const header = rows[0].map((h) => h.trim());
    const looksLikeHeader = /question/i.test(header[0] || "") || header.length >= 5;
    const start = looksLikeHeader ? 1 : 0;
    const data = rows
      .slice(start)
      .map((cols) => {
        const cells = cols.map((c) => c.trim());
        if (looksLikeHeader) {
          const obj = {};
          header.forEach((h, i) => (obj[h] = cells[i] ?? ""));
          return normalizeRow(obj);
        } else {
          const obj = {
            question: cells[0],
            A: cells[1],
            B: cells[2],
            C: cells[3],
            D: cells[4],
            correct: cells[5],
          };
          return normalizeRow(obj);
        }
      })
      .filter(Boolean);
    return data;
  }

  function loadFromJSON(text) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed.map(normalizeRow).filter(Boolean);
    } catch (e) {
      alert("Lỗi JSON: " + e.message);
    }
    return [];
  }

  /* ========== RENDERING ========== */

  function buildCategories() {
    const groups = new Map();
    bank.forEach((q, i) => {
      const cat = q.category || DEFAULT_CAT;
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat).push(i);
    });
    renderCategoryList(groups);
  }

  function renderCategoryList(groups) {
    categoryList.innerHTML = "";
    const arr = Array.from(groups.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    );
    arr.forEach(([name, indexes]) => {
      const div = document.createElement("button");
      div.className = "category btn";
      const saved = loadCategoryProgress(name);
      const tag = saved ? "• Có tiến độ" : "";
      div.innerHTML = `<span>${escapeHTML(name)}</span><span class="count">${indexes.length} câu ${tag}</span>`;
      div.addEventListener("click", () => onEnterCategory(name, indexes));
      categoryList.appendChild(div);
    });

    const allBtn = document.createElement("button");
    allBtn.className = "category btn";
    allBtn.innerHTML = `<span>Tất cả câu hỏi</span><span class="count">${bank.length} câu</span>`;
    allBtn.addEventListener("click", () =>
      onEnterCategory("Tất cả",
        Array.from({ length: bank.length }, (_, i) => i)
      )
    );
    categoryList.prepend(allBtn);
  }

  function onEnterCategory(catName, idxs) {
    const saved = loadCategoryProgress(catName);
    if (saved && saved.setIdxs && saved.setIdxs.length) {
      const ans = prompt(
        `Danh mục "${catName}" đã có tiến độ.\n` +
        `1) Tiếp tục\n` +
        `2) Review\n` +
        `3) Làm lại (xóa tiến độ)\n\n` +
        `Nhập 1, 2, hoặc 3:`,
        "1"
      );
      if (ans === "2") {
        // REVIEW
        startSet(catName, idxs, { mode: "review", saved });
        return;
      }
      if (ans === "3") {
        // RESET
        clearCategoryProgress(catName);
        startSet(catName, idxs, { mode: "fresh" });
        return;
      }
      // default: CONTINUE
      startSet(catName, idxs, { mode: "continue", saved });
    } else {
      startSet(catName, idxs, { mode: "fresh" });
    }
  }

  function startSet(catName, idxs, opts = {}) {
    currentCatName = catName;
    currentSetIdxs = (idxs || []).slice();
    currentSet = currentSetIdxs.map((i) => bank[i]).filter(Boolean);

    reviewMode = false;
    idx = 0;
    correctCount = 0;
    answered = new Map();
    locked = false;

    if (opts.mode === "continue" && opts.saved) {
      const s = opts.saved;
      idx = clamp(s.idx || 0, 0, Math.max(0, currentSet.length - 1));
      correctCount = s.correctCount || 0;
      answered = new Map(s.answered || []);
    } else if (opts.mode === "review" && opts.saved) {
      const s = opts.saved;
      idx = 0; // review từ đầu
      correctCount = s.correctCount || 0;
      answered = new Map(s.answered || []);
      reviewMode = true;
    }

    crumbs.textContent = `Danh mục: ${catName}${reviewMode ? " • Review" : ""}`;
    show(quizCard); hide(categoryScreen); hide(resultCard);
    restartBtn.disabled = false;
    renderQuestion();
    saveCategoryProgress();
  }

  function renderQuestion() {
    if (idx >= currentSet.length) return showResult();
    const q = currentSet[idx];

    // Ưu tiên dữ liệu tách context/prompt
    if (q.context || q.prompt) {
      contextBox.textContent = (q.context || "").trim();
      promptBox.textContent =
        (q.prompt ||
          "Which choice completes the text with the most logical and precise word or phrase?").trim();
    } else {
      // fallback dạng cũ
      const { context, prompt } = splitQuestionText(q.question || "");
      contextBox.textContent = context;
      promptBox.textContent = prompt;
    }

    // Render đáp án
    answersWrap.innerHTML = "";
    const opts = q.options || [q.A, q.B, q.C, q.D].filter((v) => v !== undefined);
    opts.slice(0, 4).forEach((opt, i) => {
      const btn = document.createElement("button");
      btn.className = "answer";
      btn.setAttribute("data-index", i);
      btn.setAttribute("aria-label", `Đáp án ${letterFromIndex(i)}`);
      btn.innerHTML = `<span class="pill">${letterFromIndex(i)}</span> <span>${escapeHTML(
        String(opt)
      )}</span>`;
      if (!reviewMode) {
        btn.addEventListener("click", () => handleAnswer(i, btn));
      }
      answersWrap.appendChild(btn);
    });

    // Nếu reviewMode: khóa chọn, hiển thị kết quả
    if (reviewMode) {
      const correctIndex =
        typeof q.correct === "number"
          ? clamp(q.correct, 0, 3)
          : normalizeCorrect(q.correct, q.options || []);
      const prev = answered.get(idx);
      const correctBtn = answersWrap.querySelector(`[data-index="${correctIndex}"]`);
      if (correctBtn) correctBtn.classList.add("correct");
      if (prev) {
        const userBtn = answersWrap.querySelector(`[data-index="${prev.choice}"]`);
        if (userBtn && prev.choice !== correctIndex) userBtn.classList.add("wrong");
      }
      [...answersWrap.querySelectorAll(".answer")].forEach((b) => (b.disabled = true));
    } else {
      // khôi phục nếu đã chọn
      const prev = answered.get(idx);
      if (prev) {
        const correctIndex =
          typeof q.correct === "number"
            ? clamp(q.correct, 0, 3)
            : normalizeCorrect(q.correct, q.options || []);
        const btn = answersWrap.querySelector(`[data-index="${prev.choice}"]`);
        if (btn) {
          if (prev.choice === correctIndex) btn.classList.add("correct");
          else {
            btn.classList.add("wrong");
            const cBtn = answersWrap.querySelector(`[data-index="${correctIndex}"]`);
            if (cBtn) cBtn.classList.add("correct");
          }
          [...answersWrap.querySelectorAll(".answer")].forEach((b) => (b.disabled = true));
        }
      }
    }

    setProgress();
    prevBtn.disabled = idx <= 0;
    nextBtn.disabled = idx >= currentSet.length - 1;
  }

  function flash(type, msg) {
    feedback.textContent = msg;
    feedback.className = `feedback show ${type}`;
    clearTimeout(flash._t);
    flash._t = setTimeout(() => (feedback.className = "feedback"), 900);
  }

  function handleAnswer(choiceIndex, btn) {
    if (locked || reviewMode) return;
    locked = true;

    const q = currentSet[idx];
    const correctIndex =
      typeof q.correct === "number"
        ? clamp(q.correct, 0, 3)
        : normalizeCorrect(q.correct, q.options || []);

    const buttons = [...answersWrap.querySelectorAll(".answer")];
    buttons.forEach((b) => (b.disabled = true));

    const ok = choiceIndex === correctIndex;
    if (ok) {
      btn.classList.add("correct");
      correctCount++;
      flash("ok", "✅ Chính xác!");
    } else {
      btn.classList.add("wrong");
      const correctBtn = answersWrap.querySelector(`[data-index="${correctIndex}"]`);
      if (correctBtn) correctBtn.classList.add("correct");
      flash("bad", "❌ Chưa đúng");
    }

    answered.set(idx, { choice: choiceIndex, correct: ok });
    saveCategoryProgress();
    setTimeout(() => (locked = false), AUTO_DELAY_MS / 2);
  }

  function showResult() {
    hide(quizCard);
    show(resultCard);
    const total = currentSet.length;
    const wrong = total - correctCount;
    const acc = total ? Math.round((correctCount / total) * 100) : 0;
    statCorrect.textContent = correctCount;
    statWrong.textContent = wrong;
    statAccuracy.textContent = acc + "%";
  }

  /* ========== IMPORT ========== */
  fileInput.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    const reader = new FileReader();
    reader.onload = () => {
      let data = [];
      if (ext === "json") data = loadFromJSON(reader.result);
      else data = parseCSV(reader.result);
      if (!data.length) {
        alert("Không đọc được dữ liệu. Kiểm tra lại định dạng.");
        return;
      }
      data = ensureCategory(data);

      // GỘP + KHỬ TRÙNG LẶP
      const merged = dedupeBank(bank.concat(data));
      const added = merged.length - bank.length;
      bank = merged;

      // Lưu lại phần import vào quizFixedBank, KHÔNG lưu trùng với baseBank
      try {
        const baseSigSet = new Set(baseBank.map(makeSig));
        const onlyExtra = bank.filter((q) => !baseSigSet.has(makeSig(q)));
        localStorage.setItem("quizFixedBank", JSON.stringify(onlyExtra));
      } catch {}

      buildCategories();
      alert(`Đã thêm ${added} câu mới (đã tự khử trùng lặp).`);
    };
    reader.readAsText(file, "utf-8");
  });

  /* ========== NAVIGATION & SHORTCUTS ========== */
  prevBtn.addEventListener("click", () => {
    idx = Math.max(0, idx - 1);
    renderQuestion();
  });
  nextBtn.addEventListener("click", () => {
    if (idx < currentSet.length - 1) {
      idx++;
      renderQuestion();
    } else {
      showResult();
    }
  });

  document.addEventListener("keydown", (e) => {
    const key = e.key.toUpperCase();
    if (["A", "B", "C", "D"].includes(key) && !locked && !quizCard.classList.contains("hidden") && !reviewMode) {
      const map = { A: 0, B: 1, C: 2, D: 3 };
      const i = map[key];
      const btn = answersWrap.querySelector(`[data-index="${i}"]`);
      if (btn) btn.click();
    }
    if (e.key === "ArrowLeft" && !quizCard.classList.contains("hidden")) prevBtn.click();
    if (e.key === "ArrowRight" && !quizCard.classList.contains("hidden")) nextBtn.click();
    if (e.key === "Escape" && !quizCard.classList.contains("hidden")) exitBtn.click();
  });

  // Home / Restart / Exit
  homeBtn.addEventListener("click", () => {
    saveCategoryProgress();
    hide(quizCard); hide(resultCard); show(categoryScreen);
  });

  // "Bắt đầu / Làm lại": nếu đang trong quiz -> coi như "Xóa tiến độ + làm lại"
  restartBtn.addEventListener("click", () => {
    if (!quizCard.classList.contains("hidden") && currentCatName) {
      if (confirm("Xóa toàn bộ tiến độ danh mục hiện tại và làm lại từ đầu?")) {
        clearCategoryProgress(currentCatName);
        // start lại cùng bộ câu hiện tại
        startSet(currentCatName, currentSetIdxs, { mode: "fresh" });
      }
    } else {
      // nếu đang ở màn danh mục thì không làm gì, người dùng chọn category để bắt đầu
      alert("Chọn danh mục để bắt đầu.");
    }
  });

  exitBtn.addEventListener("click", () => {
    saveCategoryProgress();
    hide(quizCard); hide(resultCard); show(categoryScreen);
  });

  /* ========== INIT ========== */
  async function init() {
    ensureUser();

    try {
      const res = await fetch("./exam.json", { cache: "no-store" });
      const base = res.ok ? await res.json() : [];
      baseBank = ensureCategory(base.map(normalizeRow).filter(Boolean));
      bank = baseBank.slice();
    } catch {
      baseBank = [];
      bank = [];
    }

    // Nối thêm những câu người dùng import trước đó (nếu có)
    try {
      const extra = JSON.parse(localStorage.getItem("quizFixedBank") || "[]");
      if (Array.isArray(extra)) {
        bank = bank.concat(ensureCategory(extra.map(normalizeRow).filter(Boolean)));
      }
    } catch {}

    // Khử trùng lặp toàn bộ
    bank = dedupeBank(bank);

    buildCategories();
    show(categoryScreen); hide(quizCard); hide(resultCard);
  }

  init();
})();
