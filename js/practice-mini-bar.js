/**
 * Resume mini bar for signed-in members.
 * Stores only the last practice slug and title. Never autoplays.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CSLPracticeMiniBar = api;
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", function () {
        api.boot();
      });
    } else {
      api.boot();
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var STORAGE_KEY = "csl-practice-resume";
  var SLUG_MAX = 80;
  var TITLE_MAX = 120;
  var SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  var PLAY_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7.5v9l8-4.5-8-4.5z" fill="currentColor"/></svg>';

  function safePracticeSlug(value) {
    var slug = String(value == null ? "" : value);
    if (slug.length > SLUG_MAX) return "";
    if (!SLUG_RE.test(slug)) return "";
    return slug;
  }

  function safePracticeTitle(value) {
    var title = String(value || "")
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!title) return "";
    return title.slice(0, TITLE_MAX);
  }

  function playerHref(slug) {
    var safe = safePracticeSlug(slug);
    if (!safe) return "";
    return "/app/practices/player/?slug=" + encodeURIComponent(safe);
  }

  function storageOf(store) {
    if (store) return store;
    try {
      if (typeof localStorage !== "undefined") return localStorage;
    } catch (e) {
      return null;
    }
    return null;
  }

  function rememberLastPractice(slug, title, store) {
    var safeSlug = safePracticeSlug(
      String(slug || "")
        .trim()
        .toLowerCase()
    );
    var safeTitle = safePracticeTitle(title);
    var storage = storageOf(store);
    if (!safeSlug || !safeTitle || !storage) return null;
    var record = { slug: safeSlug, title: safeTitle };
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(record));
    } catch (e) {
      return null;
    }
    return record;
  }

  function readLastPractice(store) {
    var storage = storageOf(store);
    if (!storage) return null;
    var raw = "";
    try {
      raw = storage.getItem(STORAGE_KEY) || "";
    } catch (e) {
      return null;
    }
    if (!raw) return null;
    var parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      clearLastPractice(storage);
      return null;
    }
    if (!parsed || typeof parsed !== "object") {
      clearLastPractice(storage);
      return null;
    }
    var slug = safePracticeSlug(parsed.slug);
    var title = safePracticeTitle(parsed.title);
    if (!slug || !title) {
      clearLastPractice(storage);
      return null;
    }
    return { slug: slug, title: title };
  }

  function clearLastPractice(store) {
    var storage = storageOf(store);
    if (!storage) return;
    try {
      storage.removeItem(STORAGE_KEY);
    } catch (e) {
      /* ignore */
    }
  }

  function isAuthPath(pathname) {
    return /\/app\/(login|register|logout|forgot-password|reset-password|onboarding)(?:\/|$)/.test(
      String(pathname || "")
    );
  }

  function isPlayerPath(pathname) {
    return /\/app\/practices\/player(?:\/|$)/.test(String(pathname || ""));
  }

  function miniBarAllowed(pathname, body) {
    if (body && body.getAttribute && body.getAttribute("data-auth-page") != null) return false;
    if (isAuthPath(pathname) || isPlayerPath(pathname)) return false;
    return /\/app(?:\/|$)/.test(String(pathname || ""));
  }

  function shouldShowMiniBar(opts) {
    var options = opts || {};
    if (!options.signedIn) return false;
    if (!miniBarAllowed(options.pathname, options.body)) return false;
    var last = options.last || readLastPractice(options.store);
    return !!(last && last.slug && last.title);
  }

  function pausePageAudio() {
    if (typeof document === "undefined") return;
    var nodes = document.querySelectorAll("audio, video");
    for (var i = 0; i < nodes.length; i += 1) {
      if (!nodes[i].paused) nodes[i].pause();
    }
  }

  function applyBarCopy(bar) {
    var lang = "en";
    try {
      lang = document.documentElement.lang === "hi" ? "hi" : "en";
    } catch (e) {
      lang = "en";
    }
    fetch("/app/i18n/" + lang + ".json", { credentials: "same-origin" })
      .then(function (res) {
        if (!res.ok) throw new Error("i18n missing");
        return res.json();
      })
      .then(function (strings) {
        if (!bar || !strings) return;
        var label = bar.querySelector("[data-mini-bar-label]");
        var play = bar.querySelector("[data-mini-bar-play]");
        var note = bar.querySelector("[data-mini-bar-note]");
        if (label && strings["miniBar.label"]) label.textContent = strings["miniBar.label"];
        if (play && strings["miniBar.play"]) play.setAttribute("aria-label", strings["miniBar.play"]);
        if (note && strings["miniBar.note"]) note.textContent = strings["miniBar.note"];
        if (strings["miniBar.region"]) bar.setAttribute("aria-label", strings["miniBar.region"]);
      })
      .catch(function () {});
  }

  function renderMiniBar(last) {
    if (typeof document === "undefined") return null;
    var existing = document.querySelector("[data-practice-mini-bar]");
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

    var href = playerHref(last.slug);
    if (!href) return null;

    var bar = document.createElement("div");
    bar.className = "app-player is-resume";
    bar.setAttribute("data-practice-mini-bar", "");
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Continue last practice");

    var inner = document.createElement("div");
    inner.className = "app-player-inner aplay-dock";

    var copy = document.createElement("div");
    copy.className = "aplay-dock-copy";

    var kicker = document.createElement("p");
    kicker.className = "aplay-duration";
    kicker.setAttribute("data-mini-bar-label", "");
    kicker.textContent = "Continue last practice";

    var title = document.createElement("a");
    title.className = "aplay-title app-resume-title";
    title.href = href;
    title.textContent = String(last.title || "");

    var note = document.createElement("p");
    note.className = "visually-hidden";
    note.setAttribute("data-mini-bar-note", "");
    note.textContent = "Opens the player at the saved position. Playback does not start on its own.";

    copy.appendChild(kicker);
    copy.appendChild(title);
    copy.appendChild(note);

    var play = document.createElement("a");
    play.className = "aplay-play app-resume-play";
    play.href = href;
    play.setAttribute("data-mini-bar-play", "");
    play.setAttribute("aria-label", "Play");
    play.innerHTML = PLAY_ICON;

    inner.appendChild(copy);
    inner.appendChild(play);
    bar.appendChild(inner);

    var tabbar = document.querySelector(".app-tabbar");
    if (tabbar && tabbar.parentNode) tabbar.parentNode.insertBefore(bar, tabbar);
    else document.body.appendChild(bar);

    document.body.classList.add("has-player-slot");
    applyBarCopy(bar);
    return bar;
  }

  function hideMiniBar() {
    if (typeof document === "undefined") return;
    var existing = document.querySelector("[data-practice-mini-bar]");
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    if (document.body) document.body.classList.remove("has-player-slot");
  }

  async function boot() {
    if (typeof document === "undefined") return;
    if (!miniBarAllowed(window.location.pathname, document.body)) {
      hideMiniBar();
      return;
    }
    var last = readLastPractice();
    if (!last) {
      hideMiniBar();
      return;
    }
    var Auth = window.CSLAuthApi;
    if (!Auth || !Auth.getMe) {
      hideMiniBar();
      return;
    }
    try {
      var me = await Auth.getMe();
      var signedIn = !!(me && me.ok && me.data && me.data.signed_in);
      if (!shouldShowMiniBar({
        signedIn: signedIn,
        pathname: window.location.pathname,
        body: document.body,
        last: last
      })) {
        hideMiniBar();
        return;
      }
      pausePageAudio();
      renderMiniBar(last);
    } catch (e) {
      hideMiniBar();
    }
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    boot: boot,
    safePracticeSlug: safePracticeSlug,
    safePracticeTitle: safePracticeTitle,
    playerHref: playerHref,
    remember: rememberLastPractice,
    rememberLastPractice: rememberLastPractice,
    readLastPractice: readLastPractice,
    clearLastPractice: clearLastPractice,
    miniBarAllowed: miniBarAllowed,
    shouldShowMiniBar: shouldShowMiniBar,
    isAuthPath: isAuthPath,
    isPlayerPath: isPlayerPath
  };
});
