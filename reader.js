(() => {
  "use strict";

  const PDFJS_VERSION = "3.11.174";
  const DOCS = {
    book: {
      id: "book",
      title: "토몰로지 경제학",
      url: "pdf/tomology_economics.pdf",
      filename: "tomology_economics.pdf",
      defaultTotal: 309
    },
    solutions: {
      id: "solutions",
      title: "토몰로지 경제학 — 해설집",
      url: "pdf/tomology_economics_solutions.pdf",
      filename: "tomology_economics_solutions.pdf",
      defaultTotal: 18
    }
  };

  const STORAGE_KEY = "tomology_ebook_state_v2";
  const LANDSCAPE_MIN_WIDTH = 680;
  const WIDE_MIN_WIDTH = 900;

  const state = {
    docId: "book",
    page: 3,
    totalPages: DOCS.book.defaultTotal,
    viewModeOverride: null, // null (auto) | "scroll" | "spread"
    activeMode: "spread", // resolved: "scroll" | "spread"
    theme: "light", // "light" | "gray" | "dark"
    zoom: 1,
    isFit: true,
    toc: { book: [], solutions: [] },
    bookmarks: { book: [], solutions: [] },
    lastPage: { book: 3, solutions: 1 },
    pdfDoc: null,
    pdfCache: new Map(),
    basePageRatio: 1.414,
    basePageWidth: 595,
    basePageHeight: 842,
    renderTasks: [],
    renderSeq: 0,
    scrollObserver: null,
    scrollRendered: new Map(), // pageNum -> { task, scale }
    isProgrammaticScroll: false,
    searchAbort: null,
    drawerOpen: false,
    activeTab: "toc"
  };

  const els = {
    drawer: document.getElementById("drawer"),
    drawerBackdrop: document.getElementById("drawerBackdrop"),
    drawerToggleBtn: document.getElementById("drawerToggleBtn"),
    drawerCloseBtn: document.getElementById("drawerCloseBtn"),
    drawerTabs: Array.from(document.querySelectorAll(".drawer-tab")),
    panelToc: document.getElementById("panelToc"),
    panelBookmarks: document.getElementById("panelBookmarks"),
    panelSearch: document.getElementById("panelSearch"),
    tocList: document.getElementById("tocList"),
    bookmarksList: document.getElementById("bookmarksList"),
    searchForm: document.getElementById("searchForm"),
    searchInput: document.getElementById("searchInput"),
    searchStatus: document.getElementById("searchStatus"),
    searchResults: document.getElementById("searchResults"),
    docBookBtn: document.getElementById("docBookBtn"),
    docSolutionsBtn: document.getElementById("docSolutionsBtn"),
    modeScrollBtn: document.getElementById("modeScrollBtn"),
    modeSpreadBtn: document.getElementById("modeSpreadBtn"),
    zoomOutBtn: document.getElementById("zoomOutBtn"),
    zoomResetBtn: document.getElementById("zoomResetBtn"),
    zoomInBtn: document.getElementById("zoomInBtn"),
    mobileZoomOutBtn: document.getElementById("mobileZoomOutBtn"),
    mobileZoomResetBtn: document.getElementById("mobileZoomResetBtn"),
    mobileZoomInBtn: document.getElementById("mobileZoomInBtn"),
    bookmarkBtn: document.getElementById("bookmarkBtn"),
    themePopoverBtn: document.getElementById("themePopoverBtn"),
    settingsPopover: document.getElementById("settingsPopover"),
    themeChips: Array.from(document.querySelectorAll("[data-theme-choice]")),
    downloadBtn: document.getElementById("downloadBtn"),
    mobileDownloadBtn: document.getElementById("mobileDownloadBtn"),
    fullscreenBtn: document.getElementById("fullscreenBtn"),
    headerChapter: document.getElementById("headerChapter"),
    footerChapter: document.getElementById("footerChapter"),
    stage: document.getElementById("stage"),
    viewport: document.getElementById("viewport"),
    loadingBanner: document.getElementById("loadingBanner"),
    loadingText: document.getElementById("loadingText"),
    errorBanner: document.getElementById("errorBanner"),
    errorText: document.getElementById("errorText"),
    retryBtn: document.getElementById("retryBtn"),
    fallbackPdfLink: document.getElementById("fallbackPdfLink"),
    bookSpread: document.getElementById("bookSpread"),
    leftSheet: document.getElementById("leftSheet"),
    rightSheet: document.getElementById("rightSheet"),
    canvasLeft: document.getElementById("canvasLeft"),
    canvasRight: document.getElementById("canvasRight"),
    scrollStack: document.getElementById("scrollStack"),
    prevPageBtn: document.getElementById("prevPageBtn"),
    nextPageBtn: document.getElementById("nextPageBtn"),
    pageSlider: document.getElementById("pageSlider"),
    pageJumpForm: document.getElementById("pageJumpForm"),
    pageInput: document.getElementById("pageInput"),
    pageTotal: document.getElementById("pageTotal"),
    progressPercent: document.getElementById("progressPercent"),
    toast: document.getElementById("toast")
  };

  let toastTimer = null;
  function showToast(message) {
    els.toast.textContent = message;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 2000);
  }

  function resolveLayoutMode() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const isLandscapeOrWide = w >= WIDE_MIN_WIDTH || (w > h && w >= LANDSCAPE_MIN_WIDTH);
    if (state.viewModeOverride === "scroll") return "scroll";
    if (state.viewModeOverride === "spread" && w >= LANDSCAPE_MIN_WIDTH) return "spread";
    return isLandscapeOrWide ? "spread" : "scroll";
  }

  function loadPersistedState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved.theme && ["light", "gray", "dark"].includes(saved.theme)) {
        state.theme = saved.theme;
      }
      if (saved.lastPage && typeof saved.lastPage === "object") {
        if (Number.isInteger(saved.lastPage.book) && saved.lastPage.book >= 1) {
          state.lastPage.book = saved.lastPage.book;
        }
        if (Number.isInteger(saved.lastPage.solutions) && saved.lastPage.solutions >= 1) {
          state.lastPage.solutions = saved.lastPage.solutions;
        }
      }
      if (saved.bookmarks && typeof saved.bookmarks === "object") {
        if (Array.isArray(saved.bookmarks.book)) {
          state.bookmarks.book = saved.bookmarks.book.filter((n) => Number.isInteger(n) && n >= 1);
        }
        if (Array.isArray(saved.bookmarks.solutions)) {
          state.bookmarks.solutions = saved.bookmarks.solutions.filter((n) => Number.isInteger(n) && n >= 1);
        }
      }
    } catch {
      // Ignore malformed storage
    }
  }

  function persistState() {
    try {
      state.lastPage[state.docId] = state.page;
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          theme: state.theme,
          lastPage: state.lastPage,
          bookmarks: state.bookmarks
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  function parseHash() {
    const hash = window.location.hash.replace(/^#/, "").trim();
    if (!hash) return null;
    const match = hash.match(/^(book|solutions)\/(\d+)$/);
    if (!match) return null;
    return { docId: match[1], page: Math.max(1, parseInt(match[2], 10)) };
  }

  function updateHash() {
    const nextHash = `#${state.docId}/${state.page}`;
    if (window.location.hash !== nextHash) {
      history.replaceState(null, "", nextHash);
    }
  }

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute(
        "content",
        theme === "dark" ? "#131518" : theme === "gray" ? "#e4e7eb" : "#f5f6f7"
      );
    }
    els.themeChips.forEach((chip) => {
      chip.setAttribute("aria-pressed", String(chip.dataset.themeChoice === theme));
    });
    persistState();
  }

  function getSpreadPages(targetPage) {
    const clamped = Math.min(Math.max(1, targetPage), state.totalPages);
    if (clamped === 1) {
      return [1];
    }
    const left = clamped % 2 === 0 ? clamped : clamped - 1;
    const right = left + 1 <= state.totalPages ? left + 1 : null;
    return right ? [left, right] : [left];
  }

  function getCurrentChapterEntry(docId, pageNum) {
    const entries = state.toc[docId] || [];
    let current = null;
    for (const entry of entries) {
      if (entry.page <= pageNum) {
        current = entry;
      } else {
        break;
      }
    }
    return current;
  }

  function updateChapterUI() {
    const entry = getCurrentChapterEntry(state.docId, state.page);
    const title = entry ? entry.title : state.docId === "book" ? "표지" : "해설집 표지";
    els.headerChapter.textContent = title;
    els.footerChapter.textContent = title;

    const tocButtons = els.tocList.querySelectorAll(".toc-item");
    tocButtons.forEach((btn) => {
      const p = Number(btn.dataset.page);
      const isCurrent = entry && p === entry.page;
      btn.classList.toggle("is-active", Boolean(isCurrent));
      if (isCurrent) {
        btn.setAttribute("aria-current", "location");
      } else {
        btn.removeAttribute("aria-current");
      }
    });
  }

  function updateControlsUI() {
    const isScroll = state.activeMode === "scroll";
    const pages = isScroll ? [state.page] : getSpreadPages(state.page);
    const first = pages[0];
    const last = pages[pages.length - 1];

    els.docBookBtn.setAttribute("aria-pressed", String(state.docId === "book"));
    els.docSolutionsBtn.setAttribute("aria-pressed", String(state.docId === "solutions"));
    els.modeScrollBtn.setAttribute("aria-pressed", String(isScroll));
    els.modeSpreadBtn.setAttribute("aria-pressed", String(!isScroll));

    els.zoomResetBtn.textContent = state.isFit ? "맞춤" : `${Math.round(state.zoom * 100)}%`;

    els.pageSlider.max = String(state.totalPages);
    els.pageSlider.value = String(first);
    els.pageInput.max = String(state.totalPages);
    els.pageInput.value = String(first);
    els.pageTotal.textContent = `/ ${state.totalPages}`;

    const pct = state.totalPages > 1 ? Math.round(((last - 1) / (state.totalPages - 1)) * 100) : 100;
    els.progressPercent.textContent = `${pct}%`;

    els.prevPageBtn.hidden = isScroll;
    els.nextPageBtn.hidden = isScroll;
    els.prevPageBtn.disabled = first <= 1;
    els.nextPageBtn.disabled = last >= state.totalPages;

    const doc = DOCS[state.docId];
    els.downloadBtn.href = doc.url;
    els.downloadBtn.download = doc.filename;
    els.mobileDownloadBtn.href = doc.url;
    els.mobileDownloadBtn.download = doc.filename;
    els.fallbackPdfLink.href = doc.url;

    const isBookmarked = state.bookmarks[state.docId].includes(state.page);
    els.bookmarkBtn.setAttribute("aria-pressed", String(isBookmarked));
    els.bookmarkBtn.setAttribute("aria-label", isBookmarked ? "책갈피 해제" : "현재 쪽 책갈피");

    updateChapterUI();
    updateHash();
  }

  function renderTocList() {
    const entries = state.toc[state.docId] || [];
    els.tocList.innerHTML = "";
    if (!entries.length) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = "목차 정보를 불러오지 못했습니다.";
      els.tocList.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const entry of entries) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `toc-item ${entry.kind === "part" ? "is-part" : "is-chapter"}`;
      btn.dataset.page = String(entry.page);

      const titleSpan = document.createElement("span");
      titleSpan.className = "toc-title";
      titleSpan.textContent = entry.title;

      const pageSpan = document.createElement("span");
      pageSpan.className = "toc-page";
      pageSpan.textContent = entry.label || String(entry.page);

      btn.append(titleSpan, pageSpan);
      btn.addEventListener("click", () => {
        goToPage(entry.page);
        closeDrawer();
      });
      frag.appendChild(btn);
    }
    els.tocList.appendChild(frag);
    updateChapterUI();
  }

  function renderBookmarksList() {
    const list = state.bookmarks[state.docId] || [];
    els.bookmarksList.innerHTML = "";
    if (!list.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "저장된 책갈피가 없습니다. 상단 책갈피 버튼이나 B 키로 현재 쪽을 기록할 수 있습니다.";
      els.bookmarksList.appendChild(empty);
      return;
    }

    const sorted = [...list].sort((a, b) => a - b);
    const frag = document.createDocumentFragment();
    for (const pageNum of sorted) {
      const entry = getCurrentChapterEntry(state.docId, pageNum);
      const row = document.createElement("div");
      row.className = "bookmark-row";

      const jumpBtn = document.createElement("button");
      jumpBtn.type = "button";
      jumpBtn.className = "bookmark-jump";

      const titleSpan = document.createElement("span");
      titleSpan.className = "bookmark-title";
      titleSpan.textContent = entry ? entry.title : `${pageNum}쪽`;

      const metaSpan = document.createElement("span");
      metaSpan.className = "bookmark-meta";
      metaSpan.textContent = `PDF ${pageNum}쪽`;

      jumpBtn.append(titleSpan, metaSpan);
      jumpBtn.addEventListener("click", () => {
        goToPage(pageNum);
        closeDrawer();
      });

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "bookmark-remove";
      removeBtn.textContent = "삭제";
      removeBtn.setAttribute("aria-label", `${pageNum}쪽 책갈피 삭제`);
      removeBtn.addEventListener("click", () => {
        state.bookmarks[state.docId] = state.bookmarks[state.docId].filter((p) => p !== pageNum);
        persistState();
        renderBookmarksList();
        updateControlsUI();
      });

      row.append(jumpBtn, removeBtn);
      frag.appendChild(row);
    }
    els.bookmarksList.appendChild(frag);
  }

  function toggleBookmark() {
    const list = state.bookmarks[state.docId];
    const idx = list.indexOf(state.page);
    if (idx >= 0) {
      list.splice(idx, 1);
      showToast(`${state.page}쪽 책갈피 해제`);
    } else {
      list.push(state.page);
      showToast(`${state.page}쪽 책갈피 저장`);
    }
    persistState();
    renderBookmarksList();
    updateControlsUI();
  }

  function cancelPendingRenders() {
    for (const task of state.renderTasks) {
      try {
        task.cancel();
      } catch {
        // Ignore finished task
      }
    }
    state.renderTasks = [];

    for (const entry of state.scrollRendered.values()) {
      if (entry.task) {
        try {
          entry.task.cancel();
        } catch {
          // Ignore
        }
      }
    }
    state.scrollRendered.clear();
  }

  function teardownScrollMode() {
    if (state.scrollObserver) {
      state.scrollObserver.disconnect();
      state.scrollObserver = null;
    }
    els.scrollStack.innerHTML = "";
    els.scrollStack.hidden = true;
    els.viewport.classList.remove("is-scroll-mode");
  }

  async function renderCanvasPage(pageNum, canvas, scale) {
    const pdfPage = await state.pdfDoc.getPage(pageNum);
    const viewport = pdfPage.getViewport({ scale });
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;

    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const task = pdfPage.render({ canvasContext: ctx, viewport });
    return { task, viewport };
  }

  async function renderSpreadView() {
    if (!state.pdfDoc) return;

    teardownScrollMode();
    const seq = ++state.renderSeq;
    cancelPendingRenders();

    const pages = getSpreadPages(state.page);
    const spreadMode = pages.length === 2;

    try {
      const firstPdfPage = await state.pdfDoc.getPage(pages[0]);
      if (seq !== state.renderSeq) return;

      const baseVp = firstPdfPage.getViewport({ scale: 1 });
      const padX = window.innerWidth >= 768 ? 132 : 24;
      const padY = window.innerWidth >= 768 ? 36 : 24;
      const availW = Math.max(240, els.viewport.clientWidth - padX);
      const availH = Math.max(240, els.viewport.clientHeight - padY);

      const widthFactor = spreadMode ? 2 : 1;
      const fitScale = Math.min(availW / (baseVp.width * widthFactor), availH / baseVp.height);
      const effectiveScale = state.isFit ? fitScale : fitScale * state.zoom;

      els.bookSpread.classList.toggle("is-spread", spreadMode);
      els.rightSheet.hidden = !spreadMode;
      els.bookSpread.hidden = false;
      els.loadingBanner.hidden = true;
      els.errorBanner.hidden = true;

      if (spreadMode) {
        const [r1, r2] = await Promise.all([
          renderCanvasPage(pages[0], els.canvasLeft, effectiveScale),
          renderCanvasPage(pages[1], els.canvasRight, effectiveScale)
        ]);
        state.renderTasks.push(r1.task, r2.task);
        await Promise.all([r1.task.promise, r2.task.promise]);
      } else {
        const r1 = await renderCanvasPage(pages[0], els.canvasLeft, effectiveScale);
        state.renderTasks.push(r1.task);
        await r1.task.promise;
      }

      if (seq !== state.renderSeq) return;

      const nextPrefetch = pages[pages.length - 1] + 1;
      if (nextPrefetch <= state.totalPages) {
        state.pdfDoc.getPage(nextPrefetch).catch(() => {});
      }
    } catch (err) {
      if (err && err.name === "RenderingCancelledException") return;
      if (seq === state.renderSeq) {
        showError("페이지를 렌더링하는 중 오류가 발생했습니다.");
      }
    }
  }

  function getScrollScale() {
    const padX = window.innerWidth >= 768 ? 48 : 20;
    const availW = Math.max(260, Math.min(els.viewport.clientWidth - padX, 860));
    const fitScale = availW / state.basePageWidth;
    return state.isFit ? fitScale : fitScale * state.zoom;
  }

  async function renderScrollSlot(slot, pageNum, scale, seq) {
    const existing = state.scrollRendered.get(pageNum);
    if (existing && existing.scale === scale && existing.done) return;

    let canvas = slot.querySelector("canvas");
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.className = "page-canvas";
      slot.insertBefore(canvas, slot.firstChild);
    }

    const record = { scale, done: false, task: null };
    state.scrollRendered.set(pageNum, record);

    try {
      const { task } = await renderCanvasPage(pageNum, canvas, scale);
      if (seq !== state.renderSeq) {
        task.cancel();
        return;
      }
      record.task = task;
      await task.promise;
      record.done = true;
      record.task = null;
    } catch (err) {
      if (!err || err.name !== "RenderingCancelledException") {
        state.scrollRendered.delete(pageNum);
      }
    }
  }

  function pruneFarScrollSlots(centerPage) {
    for (const [p, entry] of state.scrollRendered.entries()) {
      if (Math.abs(p - centerPage) > 10) {
        if (entry.task) {
          try {
            entry.task.cancel();
          } catch {
            // Ignore
          }
        }
        const slot = els.scrollStack.querySelector(`[data-page="${p}"]`);
        if (slot) {
          const c = slot.querySelector("canvas");
          if (c) {
            c.width = 0;
            c.height = 0;
            c.remove();
          }
        }
        state.scrollRendered.delete(p);
      }
    }
  }

  function scrollToSlot(pageNum, instant = true) {
    const slot = els.scrollStack.querySelector(`[data-page="${pageNum}"]`);
    if (!slot) return;
    state.isProgrammaticScroll = true;
    const top = slot.offsetTop - 10;
    els.viewport.scrollTo({ top: Math.max(0, top), behavior: instant ? "auto" : "smooth" });
    setTimeout(() => {
      state.isProgrammaticScroll = false;
    }, instant ? 60 : 350);
  }

  function buildScrollView() {
    if (!state.pdfDoc) return;

    const seq = ++state.renderSeq;
    cancelPendingRenders();
    teardownScrollMode();

    els.bookSpread.hidden = true;
    els.loadingBanner.hidden = true;
    els.errorBanner.hidden = true;
    els.viewport.classList.add("is-scroll-mode");
    els.scrollStack.hidden = false;

    const scale = getScrollScale();
    const slotW = Math.floor(state.basePageWidth * scale);
    const slotH = Math.floor(state.basePageHeight * scale);

    const frag = document.createDocumentFragment();
    for (let p = 1; p <= state.totalPages; p++) {
      const slot = document.createElement("div");
      slot.className = "scroll-page-slot";
      slot.dataset.page = String(p);
      slot.style.width = `${slotW}px`;
      slot.style.height = `${slotH}px`;

      const num = document.createElement("span");
      num.className = "scroll-page-num";
      num.textContent = String(p);
      slot.appendChild(num);

      frag.appendChild(slot);
    }
    els.scrollStack.appendChild(frag);

    state.scrollObserver = new IntersectionObserver(
      (entries) => {
        if (seq !== state.renderSeq) return;
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const p = Number(entry.target.dataset.page);
            renderScrollSlot(entry.target, p, scale, seq);
          }
        }
      },
      {
        root: els.viewport,
        rootMargin: "900px 0px"
      }
    );

    const slots = els.scrollStack.querySelectorAll(".scroll-page-slot");
    slots.forEach((slot) => state.scrollObserver.observe(slot));

    scrollToSlot(state.page, true);
    const targetSlot = els.scrollStack.querySelector(`[data-page="${state.page}"]`);
    if (targetSlot) {
      renderScrollSlot(targetSlot, state.page, scale, seq);
    }
  }

  function renderCurrentView() {
    state.activeMode = resolveLayoutMode();
    updateControlsUI();
    if (state.activeMode === "scroll") {
      buildScrollView();
    } else {
      renderSpreadView();
    }
  }

  function showLoading(message) {
    teardownScrollMode();
    els.loadingText.textContent = message;
    els.loadingBanner.hidden = false;
    els.errorBanner.hidden = true;
    els.bookSpread.hidden = true;
  }

  function showError(message) {
    teardownScrollMode();
    els.errorText.textContent = message;
    els.errorBanner.hidden = false;
    els.loadingBanner.hidden = true;
    els.bookSpread.hidden = true;
  }

  async function loadDocument(docId, targetPage) {
    if (!window.pdfjsLib) {
      showError("PDF 뷰어 엔진을 불러오지 못했습니다. 원본 PDF를 직접 열어 주세요.");
      return;
    }

    if (state.searchAbort) {
      state.searchAbort.aborted = true;
    }

    state.docId = docId;
    const doc = DOCS[docId];
    els.searchInput.value = "";
    els.searchStatus.textContent = "";
    els.searchResults.innerHTML = "";
    renderTocList();
    renderBookmarksList();

    if (state.pdfCache.has(docId)) {
      state.pdfDoc = state.pdfCache.get(docId);
      state.totalPages = state.pdfDoc.numPages;
      const firstPage = await state.pdfDoc.getPage(1);
      const vp = firstPage.getViewport({ scale: 1 });
      state.basePageWidth = vp.width;
      state.basePageHeight = vp.height;
      state.basePageRatio = vp.height / vp.width;
      state.page = Math.min(Math.max(1, targetPage || state.lastPage[docId] || 1), state.totalPages);
      persistState();
      renderCurrentView();
      return;
    }

    showLoading(`${doc.title} 불러오는 중...`);

    try {
      const loadingTask = window.pdfjsLib.getDocument({
        url: doc.url,
        cMapUrl: `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/cmaps/`,
        cMapPacked: true
      });
      loadingTask.onProgress = (prog) => {
        if (prog && prog.total > 0) {
          const pct = Math.min(100, Math.round((prog.loaded / prog.total) * 100));
          els.loadingText.textContent = `${doc.title} 불러오는 중... (${pct}%)`;
        }
      };

      const pdf = await loadingTask.promise;
      state.pdfCache.set(docId, pdf);

      if (state.docId !== docId) return;

      state.pdfDoc = pdf;
      state.totalPages = pdf.numPages;
      const firstPage = await pdf.getPage(1);
      const vp = firstPage.getViewport({ scale: 1 });
      state.basePageWidth = vp.width;
      state.basePageHeight = vp.height;
      state.basePageRatio = vp.height / vp.width;
      state.page = Math.min(Math.max(1, targetPage || state.lastPage[docId] || 1), state.totalPages);
      persistState();
      renderCurrentView();
    } catch {
      showError("PDF 문서를 불러오지 못했습니다. 다시 시도하거나 원본 PDF를 직접 열어 주세요.");
    }
  }

  function goToPage(pageNum) {
    const clamped = Math.min(Math.max(1, pageNum), state.totalPages);
    state.page = clamped;
    updateControlsUI();
    persistState();

    if (state.activeMode === "scroll") {
      scrollToSlot(clamped, true);
      pruneFarScrollSlots(clamped);
    } else {
      els.viewport.scrollTo({ top: 0, left: 0 });
      renderSpreadView();
    }
  }

  function nextPage() {
    if (state.activeMode === "scroll") {
      goToPage(state.page + 1);
      return;
    }
    const pages = getSpreadPages(state.page);
    const next = pages[pages.length - 1] + 1;
    if (next <= state.totalPages) {
      goToPage(next);
    }
  }

  function prevPage() {
    if (state.activeMode === "scroll") {
      goToPage(state.page - 1);
      return;
    }
    const pages = getSpreadPages(state.page);
    const prev = pages[0] - 1;
    if (prev >= 1) {
      goToPage(prev);
    }
  }

  function setZoom(nextZoom, fit = false) {
    state.isFit = fit;
    state.zoom = fit ? 1 : Math.min(2.2, Math.max(0.6, Number(nextZoom.toFixed(2))));
    renderCurrentView();
  }

  function setViewMode(mode) {
    state.viewModeOverride = mode;
    renderCurrentView();
  }

  function openDrawer(tab = "toc") {
    state.drawerOpen = true;
    setActiveTab(tab);
    els.drawer.classList.add("is-open");
    els.drawer.setAttribute("aria-hidden", "false");
    els.drawerBackdrop.hidden = false;
    els.drawerToggleBtn.setAttribute("aria-expanded", "true");
    closeSettingsPopover();

    if (tab === "toc") {
      const activeItem = els.tocList.querySelector(".toc-item.is-active");
      if (activeItem) activeItem.scrollIntoView({ block: "center" });
    } else if (tab === "search") {
      setTimeout(() => els.searchInput.focus(), 160);
    }
  }

  function closeDrawer() {
    state.drawerOpen = false;
    els.drawer.classList.remove("is-open");
    els.drawer.setAttribute("aria-hidden", "true");
    els.drawerBackdrop.hidden = true;
    els.drawerToggleBtn.setAttribute("aria-expanded", "false");
  }

  function setActiveTab(tab) {
    state.activeTab = tab;
    els.drawerTabs.forEach((btn) => {
      btn.setAttribute("aria-selected", String(btn.dataset.tab === tab));
    });
    els.panelToc.hidden = tab !== "toc";
    els.panelBookmarks.hidden = tab !== "bookmarks";
    els.panelSearch.hidden = tab !== "search";
  }

  function toggleSettingsPopover() {
    const isHidden = els.settingsPopover.hidden;
    els.settingsPopover.hidden = !isHidden;
    els.themePopoverBtn.setAttribute("aria-expanded", String(isHidden));
  }

  function closeSettingsPopover() {
    els.settingsPopover.hidden = true;
    els.themePopoverBtn.setAttribute("aria-expanded", "false");
  }

  function escapeHtml(str) {
    return str
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  async function runSearch(rawQuery) {
    const query = rawQuery.trim();
    if (!query || !state.pdfDoc) return;

    if (state.searchAbort) {
      state.searchAbort.aborted = true;
    }
    const token = { aborted: false };
    state.searchAbort = token;

    els.searchResults.innerHTML = "";
    els.searchStatus.textContent = "문서 전체를 검색하는 중...";

    const needle = query.toLowerCase();
    let matchCount = 0;

    for (let p = 1; p <= state.totalPages; p++) {
      if (token.aborted) return;

      if (p % 15 === 0 || p === state.totalPages) {
        els.searchStatus.textContent = `검색 중... (${p} / ${state.totalPages}쪽, ${matchCount}건)`;
      }

      try {
        const page = await state.pdfDoc.getPage(p);
        const textContent = await page.getTextContent();
        if (token.aborted) return;

        const fullText = textContent.items.map((item) => item.str).join(" ").replace(/\s+/g, " ");
        const lower = fullText.toLowerCase();
        const idx = lower.indexOf(needle);
        if (idx >= 0) {
          matchCount++;
          const start = Math.max(0, idx - 34);
          const end = Math.min(fullText.length, idx + query.length + 52);
          const prefix = start > 0 ? "..." : "";
          const suffix = end < fullText.length ? "..." : "";
          const before = escapeHtml(fullText.slice(start, idx));
          const hit = escapeHtml(fullText.slice(idx, idx + query.length));
          const after = escapeHtml(fullText.slice(idx + query.length, end));

          const chapter = getCurrentChapterEntry(state.docId, p);
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "search-result-item";
          btn.innerHTML = `
            <div class="search-result-head">
              <span>${escapeHtml(chapter ? chapter.title : "본문")}</span>
              <span>${p}쪽</span>
            </div>
            <div class="search-result-snippet">${prefix}${before}<mark>${hit}</mark>${after}${suffix}</div>
          `;
          btn.addEventListener("click", () => {
            goToPage(p);
            closeDrawer();
          });
          els.searchResults.appendChild(btn);

          if (matchCount >= 80) {
            els.searchStatus.textContent = `상위 ${matchCount}건까지 표시했습니다.`;
            return;
          }
        }
      } catch {
        // Continue scanning
      }
    }

    if (!token.aborted) {
      els.searchStatus.textContent =
        matchCount > 0 ? `총 ${matchCount}쪽에서 "${query}" 일치 항목을 찾았습니다.` : `"${query}"와 일치하는 내용이 없습니다.`;
    }
  }

  function syncPageFromScroll() {
    if (state.activeMode !== "scroll" || state.isProgrammaticScroll) return;
    const slots = els.scrollStack.children;
    if (!slots.length) return;

    const vpMid = els.viewport.scrollTop + els.viewport.clientHeight * 0.35;
    let low = 0;
    let high = slots.length - 1;
    let found = 1;

    while (low <= high) {
      const mid = (low + high) >> 1;
      const slot = slots[mid];
      const top = slot.offsetTop;
      const bottom = top + slot.offsetHeight;
      if (vpMid < top) {
        high = mid - 1;
      } else if (vpMid > bottom) {
        low = mid + 1;
      } else {
        found = mid + 1;
        break;
      }
    }
    if (low > high) {
      found = Math.min(slots.length, Math.max(1, high + 1));
    }

    if (found !== state.page) {
      state.page = found;
      updateControlsUI();
      persistState();
      pruneFarScrollSlots(found);
    }
  }

  function bindEvents() {
    els.drawerToggleBtn.addEventListener("click", () => {
      if (state.drawerOpen) closeDrawer();
      else openDrawer(state.activeTab);
    });
    els.drawerCloseBtn.addEventListener("click", closeDrawer);
    els.drawerBackdrop.addEventListener("click", closeDrawer);

    els.drawerTabs.forEach((btn) => {
      btn.addEventListener("click", () => setActiveTab(btn.dataset.tab));
    });

    els.docBookBtn.addEventListener("click", () => {
      if (state.docId !== "book") loadDocument("book", state.lastPage.book);
    });
    els.docSolutionsBtn.addEventListener("click", () => {
      if (state.docId !== "solutions") loadDocument("solutions", state.lastPage.solutions);
    });

    els.modeScrollBtn.addEventListener("click", () => setViewMode("scroll"));
    els.modeSpreadBtn.addEventListener("click", () => setViewMode("spread"));

    els.zoomOutBtn.addEventListener("click", () => setZoom(state.zoom - 0.15, false));
    els.zoomResetBtn.addEventListener("click", () => setZoom(1, true));
    els.zoomInBtn.addEventListener("click", () => setZoom(state.zoom + 0.15, false));
    els.mobileZoomOutBtn.addEventListener("click", () => setZoom(state.zoom - 0.15, false));
    els.mobileZoomResetBtn.addEventListener("click", () => setZoom(1, true));
    els.mobileZoomInBtn.addEventListener("click", () => setZoom(state.zoom + 0.15, false));

    els.bookmarkBtn.addEventListener("click", toggleBookmark);

    els.themePopoverBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleSettingsPopover();
    });

    els.themeChips.forEach((chip) => {
      chip.addEventListener("click", () => applyTheme(chip.dataset.themeChoice));
    });

    document.addEventListener("click", (e) => {
      if (!els.settingsPopover.hidden && !els.settingsPopover.contains(e.target) && !els.themePopoverBtn.contains(e.target)) {
        closeSettingsPopover();
      }
    });

    els.fullscreenBtn.addEventListener("click", () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });

    document.addEventListener("fullscreenchange", () => {
      els.fullscreenBtn.setAttribute("aria-pressed", String(Boolean(document.fullscreenElement)));
      setTimeout(() => renderCurrentView(), 120);
    });

    els.prevPageBtn.addEventListener("click", prevPage);
    els.nextPageBtn.addEventListener("click", nextPage);

    els.pageSlider.addEventListener("input", (e) => {
      els.pageInput.value = String(Number(e.target.value));
    });
    els.pageSlider.addEventListener("change", (e) => {
      goToPage(Number(e.target.value));
    });

    els.pageJumpForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const val = parseInt(els.pageInput.value, 10);
      if (!Number.isNaN(val)) {
        goToPage(val);
        els.pageInput.blur();
      }
    });

    els.searchForm.addEventListener("submit", (e) => {
      e.preventDefault();
      runSearch(els.searchInput.value);
    });

    els.retryBtn.addEventListener("click", () => {
      state.pdfCache.delete(state.docId);
      loadDocument(state.docId, state.page);
    });

    let scrollRaf = null;
    els.viewport.addEventListener(
      "scroll",
      () => {
        if (state.activeMode !== "scroll") return;
        if (scrollRaf) return;
        scrollRaf = requestAnimationFrame(() => {
          scrollRaf = null;
          syncPageFromScroll();
        });
      },
      { passive: true }
    );

    document.addEventListener("keydown", (e) => {
      const tag = document.activeElement?.tagName;
      const isTyping = tag === "INPUT" || tag === "TEXTAREA";

      if (e.key === "Escape") {
        if (state.drawerOpen) closeDrawer();
        if (!els.settingsPopover.hidden) closeSettingsPopover();
        return;
      }

      if (isTyping) return;

      if (state.activeMode === "spread") {
        if (e.key === "ArrowRight" || e.key === "PageDown") {
          e.preventDefault();
          nextPage();
          return;
        }
        if (e.key === "ArrowLeft" || e.key === "PageUp") {
          e.preventDefault();
          prevPage();
          return;
        }
        if (e.key === " ") {
          e.preventDefault();
          if (e.shiftKey) prevPage();
          else nextPage();
          return;
        }
      }

      if (e.key === "Home") {
        e.preventDefault();
        goToPage(1);
      } else if (e.key === "End") {
        e.preventDefault();
        goToPage(state.totalPages);
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setZoom(state.zoom + 0.15, false);
      } else if (e.key === "-") {
        e.preventDefault();
        setZoom(state.zoom - 0.15, false);
      } else if (e.key === "0") {
        e.preventDefault();
        setZoom(1, true);
      } else if (e.key.toLowerCase() === "t") {
        e.preventDefault();
        if (state.drawerOpen && state.activeTab === "toc") closeDrawer();
        else openDrawer("toc");
      } else if (e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleBookmark();
      } else if (e.key === "/") {
        e.preventDefault();
        openDrawer("search");
      } else if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        els.fullscreenBtn.click();
      }
    });

    let resizeTimer = null;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        renderCurrentView();
      }, 150);
    });

    window.addEventListener("hashchange", () => {
      const parsed = parseHash();
      if (!parsed) return;
      if (parsed.docId !== state.docId) {
        loadDocument(parsed.docId, parsed.page);
      } else if (parsed.page !== state.page) {
        goToPage(parsed.page);
      }
    });
  }

  async function init() {
    loadPersistedState();
    applyTheme(state.theme);

    if (window.pdfjsLib) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.worker.min.js`;
    }

    try {
      const resp = await fetch("toc.json");
      if (resp.ok) {
        state.toc = await resp.json();
      }
    } catch {
      // Proceed without TOC
    }

    bindEvents();

    const fromHash = parseHash();
    const initialDoc = fromHash ? fromHash.docId : "book";
    const initialPage = fromHash ? fromHash.page : state.lastPage[initialDoc] || (initialDoc === "book" ? 3 : 1);
    await loadDocument(initialDoc, initialPage);
  }

  init();
})();
