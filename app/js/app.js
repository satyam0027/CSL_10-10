(() => {
  var LANG_KEY = "csl-app-lang";
  var supported = { en: true, hi: true };
  var strings = null;
  var currentLang = "en";

  function resolveBase() {
    var body = document.body;
    var attr = body && body.getAttribute("data-i18n-base");
    if (attr) return new URL(attr, window.location.href).href;
    return new URL("i18n/", window.location.href).href;
  }

  function readSavedLang() {
    try {
      var saved = localStorage.getItem(LANG_KEY);
      if (saved && supported[saved]) return saved;
    } catch (e) {}
    return "en";
  }

  function saveLang(lang) {
    try { localStorage.setItem(LANG_KEY, lang); } catch (e) {}
  }

  function t(key) {
    if (!strings || !key) return "";
    return Object.prototype.hasOwnProperty.call(strings, key) ? strings[key] : "";
  }

  function applyStrings() {
    if (!strings) return;

    document.querySelectorAll("[data-i18n]").forEach(function (el) {
      var key = el.getAttribute("data-i18n");
      var value = t(key);
      if (value) el.textContent = value;
    });

    document.querySelectorAll("[data-i18n-aria]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-aria");
      var value = t(key);
      if (value) el.setAttribute("aria-label", value);
    });

    document.querySelectorAll("[data-i18n-placeholder]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-placeholder");
      var value = t(key);
      if (value) el.setAttribute("placeholder", value);
    });

    document.querySelectorAll("[data-i18n-title]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-title");
      var value = t(key);
      if (value) el.setAttribute("title", value);
    });

    var titleEl = document.querySelector("[data-i18n-page-title]");
    if (titleEl) {
      var pageKey = titleEl.getAttribute("data-i18n-page-title");
      var pageTitle = t(pageKey);
      var suffix = t("meta.documentTitleSuffix") || "CureSoulLife App";
      if (pageTitle) document.title = pageTitle + " · " + suffix;
    }

    document.documentElement.lang = currentLang;
    document.documentElement.setAttribute("data-ui-lang", currentLang);

    document.querySelectorAll("[data-app-lang]").forEach(function (select) {
      select.value = currentLang;
    });
  }

  function loadLang(lang) {
    var next = supported[lang] ? lang : "en";
    currentLang = next;
    saveLang(next);
    var url = new URL(next + ".json", resolveBase()).href;
    return fetch(url, { credentials: "same-origin" })
      .then(function (res) {
        if (!res.ok) throw new Error("i18n missing");
        return res.json();
      })
      .then(function (data) {
        strings = data;
        applyStrings();
      })
      .catch(function () {
        if (next !== "en") return loadLang("en");
      });
  }

  function bindLangSwitchers() {
    document.querySelectorAll("[data-app-lang]").forEach(function (select) {
      select.addEventListener("change", function () {
        var lang = select.value;
        if (!supported[lang] || lang === currentLang) {
          select.value = currentLang;
          return;
        }
        loadLang(lang);
      });
    });
  }

  currentLang = readSavedLang();
  document.documentElement.lang = currentLang;
  bindLangSwitchers();
  loadLang(currentLang);

  // Mark active side + tab links for the five primary destinations.
  (function markActiveNav() {
    var path = (location.pathname || "").replace(/\/index\.html$/, "/");
    document.querySelectorAll(".app-side-link, .app-tab").forEach(function (link) {
      var href = link.getAttribute("href");
      if (!href) return;
      try {
        var abs = new URL(href, location.href);
        var target = abs.pathname.replace(/\/index\.html$/, "/");
        var match =
          target === path ||
          (target !== "/app/" && path.indexOf(target) === 0);
        if (match) {
          link.classList.add("is-active");
          link.setAttribute("aria-current", "page");
        }
      } catch (e) {}
    });
  })();

  if (location.protocol !== "https:" && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
    document.body.classList.add("app-insecure");
    var note = document.createElement("p");
    note.className = "app-note";
    note.setAttribute("data-i18n", "shell.insecure");
    note.textContent = t("shell.insecure") || "This member shell is intended for HTTPS only.";
    var main = document.getElementById("app-main");
    if (main) main.prepend(note);
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/app/sw.js", { scope: "/" }).catch(function () {});
  }

  var body = document.body;
  var sidebar = document.querySelector("[data-app-sidebar]");
  var backdrop = document.querySelector("[data-sidebar-backdrop]");
  var openBtn = document.querySelector("[data-sidebar-open]");
  var closeBtn = document.querySelector("[data-sidebar-close]");
  var mqTablet = window.matchMedia("(min-width: 768px) and (max-width: 1099.98px)");
  var mqDesktop = window.matchMedia("(min-width: 1100px)");

  function setExpanded(on) {
    body.classList.toggle("sidebar-expanded", on);
    body.classList.toggle("sidebar-collapsed", !on);
    if (openBtn) openBtn.setAttribute("aria-expanded", on ? "true" : "false");
    try { localStorage.setItem("csl-app-sidebar", on ? "1" : "0"); } catch (e) {}
  }

  function closeMobileSidebar() {
    if (!sidebar) return;
    sidebar.classList.remove("is-open");
    if (backdrop) {
      backdrop.classList.remove("is-open");
      backdrop.hidden = true;
    }
    if (openBtn) openBtn.setAttribute("aria-expanded", "false");
    body.classList.remove("app-nav-lock");
  }

  function openMobileSidebar() {
    if (!sidebar) return;
    sidebar.classList.add("is-open");
    if (backdrop) {
      backdrop.hidden = false;
      backdrop.classList.add("is-open");
    }
    if (openBtn) openBtn.setAttribute("aria-expanded", "true");
    body.classList.add("app-nav-lock");
  }

  function syncSidebarMode() {
    closeMobileSidebar();
    if (mqDesktop.matches) {
      var saved = null;
      try { saved = localStorage.getItem("csl-app-sidebar"); } catch (e) {}
      setExpanded(saved !== "0");
    } else if (mqTablet.matches) {
      var savedT = null;
      try { savedT = localStorage.getItem("csl-app-sidebar"); } catch (e) {}
      setExpanded(savedT === "1");
    } else {
      body.classList.remove("sidebar-expanded", "sidebar-collapsed");
    }
  }

  if (openBtn) {
    openBtn.addEventListener("click", function () {
      if (mqDesktop.matches || mqTablet.matches) {
        setExpanded(!body.classList.contains("sidebar-expanded"));
      } else {
        if (sidebar && sidebar.classList.contains("is-open")) closeMobileSidebar();
        else openMobileSidebar();
      }
    });
  }
  if (closeBtn) closeBtn.addEventListener("click", closeMobileSidebar);
  if (backdrop) backdrop.addEventListener("click", closeMobileSidebar);
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") closeMobileSidebar();
  });
  syncSidebarMode();
  if (mqTablet.addEventListener) {
    mqTablet.addEventListener("change", syncSidebarMode);
    mqDesktop.addEventListener("change", syncSidebarMode);
  } else if (mqTablet.addListener) {
    mqTablet.addListener(syncSidebarMode);
    mqDesktop.addListener(syncSidebarMode);
  }

  // Install: no first-visit popup. Optional panel on dashboard/account. One polite return-visit suggestion.
  // localStorage UI prefs only — never private data.
  var VISIT_KEY = "csl-app-visit-count";
  var DISMISS_KEY = "csl-app-install-dismissed";
  var PRACTICE_KEY = "csl-app-practice-completed";
  var ua = navigator.userAgent || "";
  var isIos = /iphone|ipad|ipod/i.test(ua);
  var isAndroid = /android/i.test(ua);
  var isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  var isFacebook = /FBAN|FBAV|FB_IAB|FBJS/i.test(ua);
  var isInstagram = /Instagram/i.test(ua);
  var isYouTube = /YouTube|YTApp|youtube/i.test(ua);
  var isIab = isFacebook || isInstagram || isYouTube;
  var deferredPrompt = null;
  var installBtns = document.querySelectorAll("[data-install-app], [data-install-suggest-action]");
  var showStepsBtns = document.querySelectorAll("[data-install-show-steps]");
  var suggest = document.querySelector("[data-install-suggest]");
  var dismissBtn = document.querySelector("[data-install-suggest-dismiss]");
  var iabBlocks = document.querySelectorAll("[data-install-iab]");
  var manualBlocks = document.querySelectorAll("[data-install-manual]");

  function readVisitCount() {
    try { return parseInt(localStorage.getItem(VISIT_KEY) || "0", 10) || 0; } catch (e) { return 0; }
  }
  function writeVisitCount(n) {
    try { localStorage.setItem(VISIT_KEY, String(n)); } catch (e) {}
  }
  function isDismissed() {
    try { return localStorage.getItem(DISMISS_KEY) === "1"; } catch (e) { return false; }
  }
  function setDismissed() {
    try { localStorage.setItem(DISMISS_KEY, "1"); } catch (e) {}
  }
  function hasCompletedPractice() {
    try { return localStorage.getItem(PRACTICE_KEY) === "1"; } catch (e) { return false; }
  }
  // Hook for Part later: call when a practice is first completed.
  window.CSLMarkPracticeCompleted = function () {
    try { localStorage.setItem(PRACTICE_KEY, "1"); } catch (e) {}
  };

  function showManualSteps(forcePlatform) {
    manualBlocks.forEach(function (block) {
      block.hidden = false;
      var details = block.querySelectorAll("[data-install-platform]");
      details.forEach(function (el) {
        var platform = el.getAttribute("data-install-platform");
        if (forcePlatform) el.open = platform === forcePlatform;
        else if (isIos) el.open = platform === "ios";
        else if (isAndroid) el.open = platform === "android";
        else el.open = platform === "desktop";
      });
    });
  }

  function syncIab() {
    iabBlocks.forEach(function (el) { el.hidden = !isIab || isStandalone; });
  }

  function runInstallAction() {
    if (isStandalone) return;
    if (isIab) {
      syncIab();
      showManualSteps(isIos ? "ios" : isAndroid ? "android" : "desktop");
      var panel = document.querySelector("[data-install-panel]");
      if (panel) panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }
    if (deferredPrompt) {
      deferredPrompt.prompt();
      deferredPrompt.userChoice.finally(function () { deferredPrompt = null; });
      return;
    }
    showManualSteps(isIos ? "ios" : isAndroid ? "android" : "desktop");
  }

  // Capture browser prompt; never auto-show on first visit.
  window.addEventListener("beforeinstallprompt", function (event) {
    event.preventDefault();
    deferredPrompt = event;
  });

  installBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      runInstallAction();
      if (btn.hasAttribute("data-install-suggest-action") && suggest) {
        suggest.hidden = true;
      }
    });
  });
  showStepsBtns.forEach(function (btn) {
    btn.addEventListener("click", function () { showManualSteps(); });
  });
  if (dismissBtn) {
    dismissBtn.addEventListener("click", function () {
      setDismissed();
      if (suggest) suggest.hidden = true;
    });
  }

  syncIab();

  if (!isStandalone) {
    var visits = readVisitCount();
    try {
      if (!sessionStorage.getItem("csl-app-session-counted")) {
        sessionStorage.setItem("csl-app-session-counted", "1");
        visits += 1;
        writeVisitCount(visits);
      }
    } catch (e) {
      visits += 1;
      writeVisitCount(visits);
    }
    // First session: no suggestion. Later sessions (or after first completed practice): one polite suggestion until dismissed.
    var maySuggest = !isDismissed() && (visits > 1 || hasCompletedPractice());
    if (maySuggest && suggest) suggest.hidden = false;
  } else if (suggest) {
    suggest.hidden = true;
  }

  // Brief splash: symbol + wordmark on brand background only.
  var splash = document.querySelector("[data-app-splash]");
  if (splash) {
    var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var hideSplash = function () {
      splash.classList.add("is-done");
      window.setTimeout(function () {
        if (splash && splash.parentNode) splash.parentNode.removeChild(splash);
      }, reduceMotion ? 0 : 220);
    };
    window.setTimeout(hideSplash, reduceMotion ? 40 : 480);
  }

  // Notification preferences are UI-only until built. Never prompt for browser permission.
  // Locale fields (country, time zone, currency) are reserved.

  // Topbar: show exactly one of Sign in / Sign out from the live session.
  (function bindShellAuth() {
    var signIn = document.querySelector("[data-shell-sign-in]");
    var signOutBtn = document.querySelector("[data-shell-sign-out]");
    if (!signIn && !signOutBtn) return;

    function setSignedIn(on) {
      if (signIn) {
        signIn.hidden = !!on;
        signIn.setAttribute("aria-hidden", on ? "true" : "false");
      }
      if (signOutBtn) {
        signOutBtn.hidden = !on;
        signOutBtn.setAttribute("aria-hidden", on ? "false" : "true");
      }
    }

    // Default: only Sign in until /api/auth/me responds.
    setSignedIn(false);

    if (signOutBtn) {
      signOutBtn.addEventListener("click", function () {
        var AuthApi = window.CSLAuthApi;
        var loginHref = (signIn && signIn.getAttribute("href")) || "./login/index.html";
        signOutBtn.disabled = true;
        function goLogin() {
          window.location.replace(loginHref);
        }
        if (!AuthApi || !AuthApi.signOut) {
          goLogin();
          return;
        }
        AuthApi.signOut()
          .then(function (result) {
            // Always leave the shell; cookie clear is server-side.
            // If logout failed, still go to login so the user is not stuck.
            void result;
            goLogin();
          })
          .catch(goLogin);
      });
    }

    var AuthApi = window.CSLAuthApi;
    if (!AuthApi || !AuthApi.getMe) return;
    AuthApi.getMe()
      .then(function (me) {
        setSignedIn(!!(me && me.ok && me.data && me.data.signed_in));
      })
      .catch(function () {
        setSignedIn(false);
      });
  })();
})();
