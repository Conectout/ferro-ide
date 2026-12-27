(function () {
  // Theme switcher
  const themeSelect = document.getElementById("themeSelect");
  const savedTheme = localStorage.getItem("ferroide-site-theme");
  if (savedTheme && themeSelect) {
    document.documentElement.setAttribute("data-theme", savedTheme);
    themeSelect.value = savedTheme;
  }
  if (themeSelect) {
    themeSelect.addEventListener("change", function (e) {
      const next = e.target.value;
      document.documentElement.setAttribute("data-theme", next);
      localStorage.setItem("ferroide-site-theme", next);
    });
  }

  // Mobile menu
  const menuBtn = document.getElementById("mobileMenuBtn");
  const mobileNav = document.getElementById("mobileNav");
  if (menuBtn && mobileNav) {
    menuBtn.addEventListener("click", function () {
      mobileNav.hidden = !mobileNav.hidden;
    });
    mobileNav.querySelectorAll("a").forEach(function (a) {
      a.addEventListener("click", function () {
        mobileNav.hidden = true;
      });
    });
  }

  // Interactive demo tabs
  const tabs = document.querySelectorAll(".demo-tab");
  const panels = document.querySelectorAll(".demo-panel");
  tabs.forEach(function (tab) {
    tab.addEventListener("click", function () {
      const target = tab.getAttribute("data-demo");
      tabs.forEach(function (t) {
        t.classList.toggle("active", t === tab);
      });
      panels.forEach(function (p) {
        p.classList.toggle("active", p.id === "panel-" + target);
      });
    });
  });

  // Inlay hints toggle
  const toggleInlay = document.getElementById("toggleInlay");
  const lspPanel = document.getElementById("panel-lsp");
  if (toggleInlay && lspPanel) {
    toggleInlay.addEventListener("change", function () {
      lspPanel.classList.toggle("inlay-hidden", !toggleInlay.checked);
    });
  }

  // Cargo simulation output
  const simOut = document.getElementById("cargoSimOut");
  const simText = {
    run: [
      "▶ cargo run -p ferro_app --bin ferro_app",
      "   Compiling ferro_core v0.1.0",
      "   Compiling ferro_app v0.1.0",
      "    Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.66s",
      "     Running `target\\debug\\ferro_app.exe`",
      "=== Ferro Telemetry Report ===",
      "Samples    : 8",
      "Mean       : 13.32 ms",
      "P95        : 24.80 ms",
      "Throughput : 2840.75 req/s",
      "✓ Finished in 759ms (exit code 0)",
    ].join("\n"),
    test: [
      "▶ cargo test -- --nocapture",
      "   Compiling ferro_core v0.1.0",
      "   Compiling ferro_app v0.1.0",
      "running 1 test (ferro_app)",
      "test tests::rejects_nan_samples ... ok",
      "running 3 tests (ferro_core)",
      "test tests::computes_valid_summary ... ok",
      "test tests::rejects_empty_input ... ok",
      "test tests::formats_macro_generated_metrics ... ok",
      "✓ 4 passed; 0 failed; 0 ignored (finished in 809ms)",
    ].join("\n"),
    exe: [
      "▶ GET /api/cargo/download-exe?package=ferro_app&bin=ferro_app&release=true",
      "   Compiling ferro_core v0.1.0",
      "   Compiling ferro_app v0.1.0",
      "    Finished `release` profile [optimized] target(s) in 1.18s",
      "✓ Built target\\release\\ferro_app.exe (164,352 bytes)",
      "↓ Browser download triggered: ferro_app.exe",
    ].join("\n"),
  };

  if (simOut) {
    simOut.textContent = simText.run;
    document.querySelectorAll("[data-sim]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const mode = btn.getAttribute("data-sim");
        if (mode && simText[mode]) {
          simOut.textContent = simText[mode];
        }
      });
    });
  }

  // Copy buttons
  document.querySelectorAll(".copy-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      const text = btn.getAttribute("data-copy") || "";
      navigator.clipboard.writeText(text).then(function () {
        const prev = btn.textContent;
        btn.textContent = "Copied!";
        setTimeout(function () {
          btn.textContent = prev;
        }, 1600);
      });
    });
  });

  // Fetch latest GitHub Release metadata gracefully
  fetch("https://api.github.com/repos/Conectout/ferro-ide/releases/latest")
    .then(function (r) {
      return r.ok ? r.json() : null;
    })
    .then(function (rel) {
      if (!rel || !rel.tag_name) return;
      const pill = document.getElementById("releasePill");
      if (pill) {
        pill.textContent = rel.tag_name + " • Native WebView2 Desktop";
      }
      const exeAsset = Array.isArray(rel.assets)
        ? rel.assets.find(function (a) {
            return a.name === "FerroIDE-Setup.exe";
          }) ||
          rel.assets.find(function (a) {
            return a.name && a.name.endsWith(".exe");
          })
        : null;
      const sizeEl = document.getElementById("exeSizeLabel");
      if (exeAsset && typeof exeAsset.size === "number" && sizeEl) {
        sizeEl.textContent = (exeAsset.size / (1024 * 1024)).toFixed(2) + " MB";
      }
    })
    .catch(function () {
      // Static fallback already shown
    });
})();
