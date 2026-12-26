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
  window.CSLAppI18n = {
    t: t,
    lang: function () {
      return currentLang;
    }
  };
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

  (function loadPracticeMiniBar() {
    if (document.querySelector("script[src='/js/practice-mini-bar.js'], script[data-practice-mini-bar]")) {
      return;
    }
    var script = document.createElement("script");
    script.src = "/js/practice-mini-bar.js";
    script.defer = true;
    script.setAttribute("data-practice-mini-bar-src", "");
    document.body.appendChild(script);
  })();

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

  // Profile menu + session-aware Sign in / Sign out + unread badge (count only).
  var shellChrome = (function bindShellChrome() {
    var signIn = document.querySelector("[data-shell-sign-in]");
    var signOutBtn = document.querySelector("[data-shell-sign-out]");
    var profileMenu = document.querySelector("[data-app-profile-menu]");
    var profileToggle = document.querySelector("[data-profile-menu-toggle]");
    var profilePanel = document.querySelector("[data-profile-menu-panel]");
    var profileAvatar = document.querySelector("[data-profile-avatar]");
    var profileName = document.querySelector("[data-profile-name]");
    var notifBadge = document.querySelector("[data-notif-badge]");
    var notifBtn = document.querySelector("[data-app-notifications]");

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

    function setUnreadCount(n) {
      var count = Math.max(0, Number(n) || 0);
      if (!notifBadge) return;
      if (count < 1) {
        notifBadge.hidden = true;
        notifBadge.textContent = "0";
        notifBadge.setAttribute("aria-hidden", "true");
        if (notifBtn) {
          notifBtn.setAttribute(
            "aria-label",
            (t("shell.notifications") || "Notifications")
          );
        }
        return;
      }
      notifBadge.hidden = false;
      notifBadge.textContent = count > 99 ? "99+" : String(count);
      notifBadge.setAttribute("aria-hidden", "false");
      if (notifBtn) {
        notifBtn.setAttribute(
          "aria-label",
          (t("shell.notifications") || "Notifications") +
            ", " +
            count +
            " unread"
        );
      }
    }

    function initialsFromName(name) {
      var parts = String(name || "")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      if (!parts.length) return "CS";
      if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
      return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
    }

    function applyMemberSummary(member, unread) {
      var name = (member && member.display_name) || "";
      if (profileName && name) profileName.textContent = name;
      if (profileAvatar) profileAvatar.textContent = initialsFromName(name);
      setUnreadCount(unread);
    }

    function closeProfileMenu() {
      if (!profilePanel || !profileToggle) return;
      profilePanel.hidden = true;
      profileToggle.setAttribute("aria-expanded", "false");
    }

    function openProfileMenu() {
      if (!profilePanel || !profileToggle) return;
      profilePanel.hidden = false;
      profileToggle.setAttribute("aria-expanded", "true");
    }

    if (profileToggle && profilePanel) {
      profileToggle.addEventListener("click", function (event) {
        event.stopPropagation();
        if (profilePanel.hidden) openProfileMenu();
        else closeProfileMenu();
      });
      document.addEventListener("click", function (event) {
        if (!profileMenu) return;
        if (!profileMenu.contains(event.target)) closeProfileMenu();
      });
      document.addEventListener("keydown", function (event) {
        if (event.key === "Escape") closeProfileMenu();
      });
    }

    setSignedIn(false);
    setUnreadCount(0);

    if (signOutBtn) {
      signOutBtn.addEventListener("click", function () {
        var AuthApi = window.CSLAuthApi;
        var loginHref = (signIn && signIn.getAttribute("href")) || "./login/index.html";
        signOutBtn.disabled = true;
        closeProfileMenu();
        function goLogin() {
          window.location.replace(loginHref);
        }
        if (!AuthApi || !AuthApi.signOut) {
          goLogin();
          return;
        }
        AuthApi.signOut().then(goLogin).catch(goLogin);
      });
    }

    var notifMenu = document.querySelector("[data-app-notif-menu]");
    var notifPanel = document.querySelector("[data-notif-panel]");
    var notifList = document.querySelector("[data-notif-list]");
    var notifEmpty = document.querySelector("[data-notif-empty]");
    var notifMarkAll = document.querySelector("[data-notif-mark-all]");

    function closeNotifPanel() {
      if (!notifPanel || !notifBtn) return;
      notifPanel.hidden = true;
      notifBtn.setAttribute("aria-expanded", "false");
    }

    function openNotifPanel() {
      if (!notifPanel || !notifBtn) return;
      notifPanel.hidden = false;
      notifBtn.setAttribute("aria-expanded", "true");
      loadNotifications();
    }

    function renderNotifications(items) {
      if (!notifList) return;
      notifList.querySelectorAll("[data-notif-item]").forEach(function (el) {
        el.parentNode.removeChild(el);
      });
      if (!items || !items.length) {
        if (notifEmpty) notifEmpty.hidden = false;
        return;
      }
      if (notifEmpty) notifEmpty.hidden = true;
      items.forEach(function (item) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "app-notif-item" + (item.status === "unread" ? " is-unread" : "");
        btn.setAttribute("data-notif-item", item.id);
        var title = document.createElement("strong");
        title.textContent = item.title || "CureSoulLife update";
        var body = document.createElement("span");
        body.textContent = item.body || "";
        var when = document.createElement("span");
        when.className = "app-notif-when";
        when.textContent = item.created_at ? String(item.created_at).replace("T", " ").slice(0, 16) : "";
        btn.appendChild(title);
        btn.appendChild(body);
        btn.appendChild(when);
        btn.addEventListener("click", function () {
          var AuthApi = window.CSLAuthApi;
          if (!AuthApi || !AuthApi.postNotifications) return;
          AuthApi.postNotifications({ action: "mark_read", id: item.id }).then(function (res) {
            if (res && res.ok && res.data) {
              setUnreadCount(res.data.unread_count);
              btn.classList.remove("is-unread");
            }
          });
        });
        notifList.appendChild(btn);
      });
    }

    function loadNotifications() {
      var AuthApi = window.CSLAuthApi;
      if (!AuthApi || !AuthApi.getNotifications) return;
      AuthApi.getNotifications("list").then(function (res) {
        if (!res || !res.ok || !res.data) {
          renderNotifications([]);
          return;
        }
        setUnreadCount(res.data.unread_count);
        renderNotifications(res.data.notifications || []);
      });
    }

    if (notifBtn && notifPanel) {
      notifBtn.addEventListener("click", function (event) {
        event.stopPropagation();
        if (notifPanel.hidden) openNotifPanel();
        else closeNotifPanel();
      });
      document.addEventListener("click", function (event) {
        if (!notifMenu) return;
        if (!notifMenu.contains(event.target)) closeNotifPanel();
      });
      document.addEventListener("keydown", function (event) {
        if (event.key === "Escape") closeNotifPanel();
      });
    }
    if (notifMarkAll) {
      notifMarkAll.addEventListener("click", function () {
        var AuthApi = window.CSLAuthApi;
        if (!AuthApi || !AuthApi.postNotifications) return;
        AuthApi.postNotifications({ action: "mark_all_read" }).then(function (res) {
          if (res && res.ok) {
            setUnreadCount(0);
            loadNotifications();
          }
        });
      });
    }

    return {
      setSignedIn: setSignedIn,
      setUnreadCount: setUnreadCount,
      applyMemberSummary: applyMemberSummary,
      closeNotifPanel: closeNotifPanel,
      loadNotifications: loadNotifications
    };
  })();

  // Home dashboard: one first-screen fetch; hide empty sections; reorder by persona.
  (function bindHomeDashboard() {
    var root = document.querySelector("[data-home-dashboard]");
    if (!root) {
      var AuthApiOnly = window.CSLAuthApi;
      if (!AuthApiOnly || !AuthApiOnly.getMe) return;
      AuthApiOnly.getMe()
        .then(function (me) {
          var signedIn = !!(me && me.ok && me.data && me.data.signed_in);
          shellChrome.setSignedIn(signedIn);
          if (!signedIn) {
            shellChrome.setUnreadCount(0);
            return;
          }
          shellChrome.applyMemberSummary(me.data.member || {}, me.data.unread_notifications);
        })
        .catch(function () {
          shellChrome.setSignedIn(false);
          shellChrome.setUnreadCount(0);
        });
      return;
    }

    var statusEl = root.querySelector("[data-home-status]");
    var stack = root.querySelector("[data-home-stack]");
    var AuthApi = window.CSLAuthApi;

    function showSection(key, on) {
      var el = root.querySelector('[data-home-section="' + key + '"]');
      if (!el) return null;
      el.hidden = !on;
      return el;
    }

    function clearList(node) {
      if (!node) return;
      while (node.firstChild) node.removeChild(node.firstChild);
    }

    function addListLink(list, href, title, meta, progressPct) {
      var li = document.createElement("li");
      var a = document.createElement(href ? "a" : "div");
      if (href) a.href = href;
      var strong = document.createElement("strong");
      strong.textContent = title || "";
      a.appendChild(strong);
      if (meta) {
        var span = document.createElement("span");
        span.className = "app-home-meta";
        span.textContent = meta;
        a.appendChild(span);
      }
      if (progressPct != null && progressPct >= 0) {
        var bar = document.createElement("span");
        bar.className = "app-home-progress";
        bar.setAttribute("aria-hidden", "true");
        var fill = document.createElement("i");
        fill.style.width = Math.max(0, Math.min(100, progressPct)) + "%";
        bar.appendChild(fill);
        a.appendChild(bar);
      }
      li.appendChild(a);
      list.appendChild(li);
    }

    function formatSessionWhen(iso, timezone) {
      if (!iso) return "";
      try {
        var d = new Date(iso);
        return d.toLocaleString(undefined, {
          weekday: "short",
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
          timeZone: timezone || undefined
        });
      } catch (e) {
        return String(iso);
      }
    }

    function installSupported() {
      if (isStandalone) return false;
      if (deferredPrompt) return true;
      if (isIos || isAndroid || isIab) return true;
      return false;
    }

    function applyInstallVisibility() {
      var section = root.querySelector('[data-home-section="install_pwa"]');
      if (!section) return;
      var show = installSupported();
      section.hidden = !show;
      if (show) syncIab();
    }

    function applyHome(payload) {
      if (!payload || !payload.ok) return;
      shellChrome.setSignedIn(!!payload.signed_in);
      shellChrome.applyMemberSummary(payload.member || {}, payload.unread_notifications);
      if (statusEl) statusEl.hidden = true;

      var sections = payload.sections || {};
      var order = payload.section_order || [];
      var i;

      // Welcome
      var welcome = sections.welcome;
      var welcomeEl = showSection("welcome", !!welcome);
      if (welcomeEl && welcome) {
        var h = welcomeEl.querySelector("[data-home-welcome-headline]");
        var b = welcomeEl.querySelector("[data-home-welcome-blurb]");
        if (h) h.textContent = welcome.headline || "";
        if (b) b.textContent = welcome.blurb || "";
      }

      // Continue your practice
      var contPractice = sections.continue_practice;
      var contPracticeEl = showSection("continue_practice", !!(contPractice && contPractice.href && contPractice.title));
      if (contPracticeEl && contPractice) {
        var cpTitle = contPracticeEl.querySelector("[data-home-continue-practice-title]");
        var cpMeta = contPracticeEl.querySelector("[data-home-continue-practice-meta]");
        var cpLink = contPracticeEl.querySelector("[data-home-continue-practice-link]");
        if (cpTitle) cpTitle.textContent = contPractice.title || "";
        var cpBits = [];
        if (contPractice.duration_label) cpBits.push(contPractice.duration_label);
        if (contPractice.progress_pct != null) cpBits.push(Math.round(contPractice.progress_pct) + "%");
        if (cpMeta) cpMeta.textContent = cpBits.join(" · ");
        if (cpLink && contPractice.href) cpLink.setAttribute("href", contPractice.href);
      }

      // Continue learning (one module card; hidden when no module is published)
      var learnCard = sections.continue_learning;
      var learnMode = learnCard && /^(continue|start|all_done)$/.test(learnCard.mode) ? learnCard.mode : "";
      var learnModule = learnCard && learnCard.module && learnCard.module.slug ? learnCard.module : null;
      var learnEl = showSection("continue_learning", !!learnMode && (learnMode === "all_done" || !!learnModule));
      if (learnEl && learnMode) {
        learnEl.querySelectorAll("[data-home-learning-heading]").forEach(function (node) {
          node.hidden = node.getAttribute("data-home-learning-heading") !== learnMode;
        });
        learnEl.querySelectorAll("[data-home-learning-cta]").forEach(function (node) {
          node.hidden = node.getAttribute("data-home-learning-cta") !== learnMode;
        });
        var lTitle = learnEl.querySelector("[data-home-learning-title]");
        var lMeta = learnEl.querySelector("[data-home-learning-meta]");
        var lDone = learnEl.querySelector("[data-home-learning-done-note]");
        var lLink = learnEl.querySelector("[data-home-learning-link]");
        if (lTitle) {
          lTitle.textContent = learnModule ? learnModule.title || "" : "";
          lTitle.hidden = !learnModule;
          lTitle.setAttribute("lang", learnModule && learnModule.language === "hi" ? "hi" : "en");
        }
        if (lMeta) {
          var minutes = learnModule && learnModule.estimated_minutes;
          lMeta.textContent = minutes ? (t("learn.minutes") || "{n} min").replace("{n}", String(minutes)) : "";
          lMeta.hidden = !minutes;
        }
        if (lDone) lDone.hidden = learnMode !== "all_done";
        var learnHref = learnModule && /^\/app\/learn\/module\/\?m=[a-z0-9-]+$/.test(learnModule.href || "")
          ? learnModule.href
          : "/app/learn/";
        if (lLink) lLink.setAttribute("href", learnMode === "all_done" ? "/app/learn/" : learnHref);
      }

      // Today's practice
      var today = sections.today_practice;
      var todayEl = showSection("today_practice", !!(today && today.practice));
      if (todayEl && today && today.practice) {
        var title = todayEl.querySelector("[data-home-today-title]");
        var meta = todayEl.querySelector("[data-home-today-meta]");
        var link = todayEl.querySelector("[data-home-today-link]");
        if (title) title.textContent = today.practice.title || "";
        var bits = [];
        if (today.practice.duration_label) bits.push(today.practice.duration_label);
        bits.push(today.note || "Audio is not downloaded on this page.");
        if (meta) meta.textContent = bits.join(" · ");
        if (link && today.practice.href) link.setAttribute("href", today.practice.href);
      }

      // Continue
      var cont = sections.continue_journey;
      var contEl = showSection("continue_journey", !!(cont && cont.items && cont.items.length));
      if (contEl && cont) {
        var contList = contEl.querySelector("[data-home-continue-list]");
        clearList(contList);
        cont.items.forEach(function (item) {
          addListLink(
            contList,
            item.href,
            item.title,
            Math.round(item.progress_pct || 0) + "%",
            item.progress_pct
          );
        });
      }

      // Upcoming session
      var session = sections.upcoming_session;
      var sessionEl = showSection("upcoming_session", !!session);
      if (sessionEl && session) {
        sessionEl.classList.toggle("is-pinned", !!session.is_today);
        var sMeta = sessionEl.querySelector("[data-home-session-meta]");
        var sLink = sessionEl.querySelector("[data-home-session-link]");
        if (sMeta) {
          sMeta.textContent =
            (session.is_today ? (t("dashboard.sessionToday") || "Today") + " · " : "") +
            formatSessionWhen(session.scheduled_start, session.timezone);
        }
        if (sLink && session.href) sLink.setAttribute("href", session.href);
      }

      // Explore
      var explore = sections.explore_journey;
      var exploreEl = showSection("explore_journey", !!(explore && explore.links && explore.links.length));
      if (exploreEl && explore) {
        var grid = exploreEl.querySelector("[data-home-explore-grid]");
        clearList(grid);
        explore.links.forEach(function (link) {
          var a = document.createElement("a");
          a.className = "app-dash-card";
          a.href = link.href;
          var h3 = document.createElement("h3");
          h3.textContent = link.title;
          var p = document.createElement("p");
          p.textContent = link.copy || "";
          a.appendChild(h3);
          a.appendChild(p);
          grid.appendChild(a);
        });
      }

      // Recommended (rule-based; never clinical wording)
      var rec = sections.recommended;
      var recEl = showSection("recommended", !!(rec && rec.items && rec.items.length));
      if (recEl && rec) {
        var recList = recEl.querySelector("[data-home-recommended-list]");
        var recDisclaimer = recEl.querySelector("[data-home-recommended-disclaimer]");
        clearList(recList);
        rec.items.forEach(function (entry) {
          var item = entry.item || {};
          var metaBits = [];
          if (entry.reason_label) metaBits.push(entry.reason_label);
          if (item.duration_label) metaBits.push(item.duration_label);
          addListLink(
            recList,
            item.href,
            item.title,
            metaBits.join(" · ")
          );
        });
        if (recDisclaimer) {
          recDisclaimer.textContent =
            rec.disclaimer ||
            t("dashboard.recommendedDisclaimer") ||
            "Suggestions are learning ideas from your interests and activity. They are not a diagnosis, medical advice or a treatment plan.";
        }
      }

      // Announcement
      var announcement = sections.announcement;
      var annEl = showSection("announcement", !!(announcement && announcement.title));
      if (annEl && announcement) {
        var annTitle = annEl.querySelector("[data-home-announcement-title]");
        var annBody = annEl.querySelector("[data-home-announcement-body]");
        if (annTitle) annTitle.textContent = announcement.title;
        if (annBody) annBody.textContent = announcement.body || "";
      }

      // Entry cards (module_status driven; no prices; Continue when owned)
      var entry = sections.entry_cards;
      var entryEl = showSection(
        "entry_cards",
        !!(entry && entry.cards && entry.cards.length)
      );
      if (entryEl && entry) {
        var entryGrid = entryEl.querySelector("[data-home-entry-grid]");
        clearList(entryGrid);
        entry.cards.forEach(function (card) {
          var article = document.createElement("article");
          article.className = "app-dash-card app-entry-card";
          article.setAttribute("data-module-key", card.module_key || "");
          article.setAttribute("data-module-status", card.status || "");

          var status = document.createElement("p");
          status.className = "app-entry-status";
          status.textContent = card.status_label || card.status || "";

          var h3 = document.createElement("h3");
          h3.textContent = card.title || "";

          var p = document.createElement("p");
          p.textContent = card.copy || "";

          var actions = document.createElement("div");
          actions.className = "app-card-actions";
          var cta = card.cta || {};
          if (cta.enabled === false) {
            var soon = document.createElement("span");
            soon.className = "app-btn app-btn-quiet is-disabled";
            soon.setAttribute("aria-disabled", "true");
            soon.textContent = cta.label || "Coming soon";
            actions.appendChild(soon);
          } else {
            var link = document.createElement("a");
            link.className =
              "app-btn" + (cta.action === "enquiry" ? " app-btn-quiet" : "");
            link.href = cta.href || card.href || "#";
            link.textContent = cta.label || "Open";
            actions.appendChild(link);
          }

          article.appendChild(status);
          article.appendChild(h3);
          article.appendChild(p);
          article.appendChild(actions);
          entryGrid.appendChild(article);
        });
      }

      // Weekly activity
      var weekly = sections.weekly_activity;
      var weeklyEl = showSection(
        "weekly_activity",
        !!(weekly && weekly.events && weekly.events.length)
      );
      if (weeklyEl && weekly) {
        var weeklyList = weeklyEl.querySelector("[data-home-weekly-list]");
        clearList(weeklyList);
        weekly.events.forEach(function (ev) {
          var label = ev.event_type || "activity";
          if (ev.subject_key) label += " · " + ev.subject_key;
          addListLink(weeklyList, null, label, ev.occurred_at ? formatSessionWhen(ev.occurred_at) : "");
        });
      }

      // My Learning (owned courses only)
      var learning = sections.my_learning;
      var learningEl = showSection(
        "my_learning",
        !!(learning && learning.courses && learning.courses.length)
      );
      if (learningEl && learning) {
        var learnList = learningEl.querySelector("[data-home-learning-list]");
        clearList(learnList);
        learning.courses.forEach(function (row) {
          var product = row.product || {};
          addListLink(learnList, product.href || "./academy/index.html", product.title || "Course");
        });
      }

      // Upcoming programs
      var programs = sections.upcoming_programs;
      var programsEl = showSection(
        "upcoming_programs",
        !!(programs && programs.programs && programs.programs.length)
      );
      if (programsEl && programs) {
        var progList = programsEl.querySelector("[data-home-programs-list]");
        clearList(progList);
        programs.programs.forEach(function (p) {
          addListLink(progList, p.href, p.title);
        });
      }

      // Install: only where supported (client gate)
      applyInstallVisibility();

      // Reorder visible sections
      if (stack && order.length) {
        for (i = 0; i < order.length; i += 1) {
          var node = root.querySelector('[data-home-section="' + order[i] + '"]');
          if (node && !node.hidden) stack.appendChild(node);
        }
      }
    }

    window.addEventListener("beforeinstallprompt", function () {
      applyInstallVisibility();
    });

    if (!AuthApi || !AuthApi.getMemberHome) {
      if (statusEl) {
        statusEl.textContent = t("dashboard.loadError") || "Home could not load.";
      }
      return;
    }

    AuthApi.getMemberHome()
      .then(function (res) {
        if (!res || !res.ok || !res.data) {
          if (statusEl) {
            statusEl.hidden = false;
            statusEl.textContent = t("dashboard.loadError") || "Home could not load.";
          }
          shellChrome.setSignedIn(false);
          return;
        }
        applyHome(res.data);
        if (res.data.signed_in && window.CSLMemberActivity) {
          window.CSLMemberActivity.recordEvent("dashboard_view", {
            subject_kind: "dashboard",
            subject_key: "home"
          });
        }
      })
      .catch(function () {
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.textContent = t("dashboard.loadError") || "Home could not load.";
        }
        shellChrome.setSignedIn(false);
      });
  })();
})();
