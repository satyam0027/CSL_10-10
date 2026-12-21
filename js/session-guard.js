/**
 * Private page guard: revalidate session on pageshow (Back/bfcache) and after logout.
 * Never shows member UI from a cached page without a live session check.
 */
(function (root) {
  if (!root || !root.document) return;

  /**
   * Login only for save progress, buy, book, or member dashboard areas.
   * Public: first 10 guided practices + check-in Basic Result (no gate).
   */
  function isPrivatePath(pathname) {
    if (/\/app\/practices\/player\b/.test(pathname)) return true;
    if (/\/app\/practices\/history\b/.test(pathname)) return true;
    if (/\/app\/learn(?:\/|$)/.test(pathname)) return true;
    return /\/app\/(account|admin|payments|onboarding|progress|membership)\b/.test(
      pathname
    );
  }

  function isSignedIn(me) {
    if (!me || !me.ok) return false;
    var data = me.data || me;
    return !!(data && data.signed_in);
  }

  async function revalidate() {
    if (!isPrivatePath(root.location.pathname)) return;
    if (!root.CSLAuthApi || !root.CSLAuthApi.getMe) return;
    try {
      var me = await root.CSLAuthApi.getMe();
      if (!isSignedIn(me)) {
        if (root.CSLAuthApi.clearMemberClientState) {
          root.CSLAuthApi.clearMemberClientState();
        }
        var login =
          "/app/login/index.html?return=" +
          encodeURIComponent(root.location.pathname + root.location.search);
        root.location.replace(login);
      }
    } catch (e) {
      /* leave page; network may be offline */
    }
  }

  root.addEventListener("pageshow", function (event) {
    // Always re-check when restored from bfcache after logout.
    if (event.persisted || isPrivatePath(root.location.pathname)) {
      revalidate();
    }
  });

  if (root.document.readyState === "loading") {
    root.document.addEventListener("DOMContentLoaded", revalidate);
  } else {
    revalidate();
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
