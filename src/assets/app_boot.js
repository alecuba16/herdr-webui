(function () {
  const LAYOUT_KEY = "herdr-web-layout";
  const MOBILE_QUERY = "(max-width: 760px)";
  const cssLoads = {};
  const scriptLoads = {};

  function readLayoutPreference() {
    try {
      const value = localStorage.getItem(LAYOUT_KEY);
      if (value === "desktop" || value === "mobile") return value;
    } catch (_) {}
    return "auto";
  }

  function prefersMobile() {
    const preference = readLayoutPreference();
    if (preference === "mobile") return true;
    if (preference === "desktop") return false;
    return !!(window.matchMedia && window.matchMedia(MOBILE_QUERY).matches);
  }

  function resolvedLayout() {
    return prefersMobile() ? "mobile" : "desktop";
  }

  function loadCss(href) {
    if (cssLoads[href]) return cssLoads[href];
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
    cssLoads[href] = link;
    return link;
  }

  function loadScript(src) {
    if (scriptLoads[src]) return scriptLoads[src];
    const script = document.createElement("script");
    script.async = false;
    script.src = src;
    scriptLoads[src] = new Promise((resolve, reject) => {
      script.onload = resolve;
      script.onerror = () => reject(Error("Failed to load " + src));
    });
    document.body.appendChild(script);
    return scriptLoads[src];
  }

  async function loadScriptsSequentially(sources) {
    for (const src of sources) await loadScript(src);
  }

  async function loadLayout() {
    const layout = resolvedLayout();
    const mobile = layout === "mobile";
    document.documentElement.dataset.herdrLayout = layout;
    if (mobile) {
      loadCss("/assets/shared/file-tree.css");
      loadCss("/assets/mobile/app.css");
      loadCss("/assets/mobile/tour.css");
    } else {
      loadCss("/assets/desktop/app.css");
      loadCss("/assets/desktop/shortcuts.css");
      loadCss("/assets/desktop/tour.css");
      loadCss("/assets/desktop/search.css");
      loadCss("/assets/shared/file-tree.css");
    }
    loadCss("/assets/shared/colors.css");
    loadCss("/assets/shared/palette.css");
    loadCss("/assets/shared/tokens.css");
    loadCss("/assets/shared/skeleton.css");
    loadCss("/assets/shared/primitives.css");
    loadCss("/assets/shared/scrollbars.css");
    loadCss("/assets/shared/alert-card.css");
    loadCss("/assets/vendor/wterm.css");
    loadCss("/assets/shared/file-icons.css");
    loadCss("/assets/shared/content-search.css");
    await loadScriptsSequentially([
      "/assets/shared/core.js",
      "/assets/shared/http.js",
      "/assets/shared/skeleton.js",
      "/assets/shared/attention.js",
      "/assets/shared/attention-markers.js",
      "/assets/shared/alert-card.js",
      "/assets/shared/options.js",
      "/assets/shared/actions.js",
      "/assets/shared/backend-state.js",
      "/assets/shared/prompt-cards.js",
      "/assets/shared/tour-driver.js",
      "/assets/shared/terminal-input.js",
      "/assets/shared/lens-model.js",
      "/assets/shared/file-icons.js",
      "/assets/shared/file-tree.js",
      "/assets/shared/line-context.js",
      "/assets/shared/file-content-search.js",
      "/assets/shared/workspace-search.js",
      "/assets/shared/settings-feedback.js",
      "/assets/shared/settings-confirm.js",
      "/assets/vendor/wterm.js",
      "/assets/shared/markdown-preview.js",
      "/assets/shared/editor.js",
      "/assets/shared/lsp.js",
      "/assets/shared/terminal-fit.js",
      "/assets/shared/terminal-adapter.js",
      "/assets/shared/graphics-bridge.js",
      ...(mobile ? [
        "/assets/mobile/core.js",
        "/assets/mobile/attention.js",
        "/assets/mobile/terminal.js",
        "/assets/mobile/worktrees.js",
        "/assets/mobile/directory-picker.js",
        "/assets/mobile/file-browser.js",
        "/assets/mobile/notes.js",
        "/assets/mobile/tour-steps.js",
        "/assets/mobile/tour.js",
        "/assets/mobile/settings.js",
        "/assets/mobile/search.js",
        "/assets/mobile/git.js",
        "/assets/mobile/composer.js",
        "/assets/mobile/lens.js",
        "/assets/mobile/sessions.js",
        "/assets/mobile/events.js",
        "/assets/mobile/screens.js",
        "/assets/mobile/panels.js",
        "/assets/mobile/workmeta.js",
        "/assets/mobile/theme.js",
        "/assets/mobile/actions.js",
        "/assets/mobile/backend.js",
        "/assets/mobile/app.js",
      ] : [
        "/assets/desktop/search.js",
        "/assets/desktop/directory-picker.js",
        "/assets/desktop/modal-drag.js",
        "/assets/desktop/app.js",
      ]),
    ]);
    watchAutoLayout(layout);
  }

  function watchAutoLayout(currentLayout) {
    if (readLayoutPreference() !== "auto" || !window.matchMedia) return;
    const media = window.matchMedia(MOBILE_QUERY);
    const onChange = () => {
      if (readLayoutPreference() !== "auto") return;
      const nextLayout = resolvedLayout();
      if (nextLayout === currentLayout) return;
      window.location.reload();
    };
    if (media.addEventListener) media.addEventListener("change", onChange);
    else if (media.addListener) media.addListener(onChange);
  }

  window.HerdrLoadCss = loadCss;
  window.HerdrLoadScript = loadScript;
  loadLayout();
})();
