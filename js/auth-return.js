/**
 * Shared auth return-path helpers for /login/, /register/, /app/login/ and /app/register/.
 * Allow-listed internal paths only. Join Free / unsafe values fall back to /app/.
 * Example: ?return=/app/practices/ (Yoga Nidra Coming Soon until Part 06) returns there after sign-in.
 * No external redirects.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CSLAuthReturn = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var AUTH_RETURN_FALLBACK = "/app/";
  var AUTH_RETURN_PARAM = "return";

  // Practice, course, appointment, check-in and guidance trees (public + /app/).
  var ALLOWED_PREFIXES = [
    "/app/",
    "/practices/",
    "/guided-practices/",
    "/yoga/",
    "/meditation/",
    "/ayurveda/",
    "/yoga-ayurveda/",
    "/academy/",
    "/programs/",
    "/guidance/",
    "/personal-guidance/",
    "/mentorship/"
  ];

  var ALLOWED_EXACT = {
    "/app": true,
    "/app/": true,
    "/app/index.html": true
  };

  var AUTH_PATH_RE = /(?:^|\/)(?:app\/)?(?:login|register)(?:\/index\.html)?\/?$/i;

  function decodeSafe(value) {
    try {
      return decodeURIComponent(value);
    } catch (e) {
      return null;
    }
  }

  function hasBackslash(value) {
    return value.indexOf("\\") !== -1 || /%5c/i.test(value);
  }

  function normalizeCandidate(raw) {
    if (raw == null) return null;
    var s = String(raw).trim();
    if (!s) return null;
    if (hasBackslash(s)) return null;

    var decoded = decodeSafe(s);
    if (decoded == null) return null;
    if (hasBackslash(decoded)) return null;

    // Full URLs / schemes (http:, javascript:, data:, etc.)
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(decoded)) return null;
    // Protocol-relative
    if (decoded.charAt(0) === "/" && decoded.charAt(1) === "/") return null;
    if (decoded.charAt(0) !== "/") return null;

    var pathOnly = decoded.split("?")[0].split("#")[0];
    if (!pathOnly || pathOnly.charAt(0) !== "/") return null;
    if (pathOnly.charAt(0) === "/" && pathOnly.charAt(1) === "/") return null;
    if (hasBackslash(pathOnly)) return null;

    var segments = pathOnly.split("/");
    for (var i = 0; i < segments.length; i += 1) {
      if (segments[i] === ".." || segments[i] === ".") return null;
    }

    if (pathOnly === "/app") pathOnly = "/app/";
    return pathOnly + safeQuery(decoded);
  }

  function safeQuery(decoded) {
    var qIndex = String(decoded || "").indexOf("?");
    if (qIndex < 0) return "";
    var raw = String(decoded).slice(qIndex + 1).split("#")[0];
    if (!raw) return "";
    var params = new URLSearchParams(raw);
    var out = new URLSearchParams();
    params.forEach(function (value, key) {
      if (!/^[A-Za-z0-9_]+$/.test(key)) return;
      if (!/^[A-Za-z0-9._~-]+$/.test(value) || value.length > 120) return;
      out.set(key, value);
    });
    var encoded = out.toString();
    return encoded ? "?" + encoded : "";
  }

  function pathOnlyOf(candidate) {
    return String(candidate || "").split("?")[0];
  }

  function isAllowedReturnPath(raw) {
    var candidate = normalizeCandidate(raw);
    if (!candidate) return false;
    var path = pathOnlyOf(candidate);
    if (ALLOWED_EXACT[path]) return true;
    for (var i = 0; i < ALLOWED_PREFIXES.length; i += 1) {
      if (path === ALLOWED_PREFIXES[i].slice(0, -1)) return true;
      if (path.indexOf(ALLOWED_PREFIXES[i]) === 0) return true;
    }
    return false;
  }

  function sanitizeReturnPath(raw, fallback) {
    var safeFallback = fallback == null ? AUTH_RETURN_FALLBACK : fallback;
    if (isAllowedReturnPath(raw)) return normalizeCandidate(raw);
    return safeFallback;
  }

  function getReturnPathFromSearch(search, fallback) {
    var query = String(search == null ? "" : search);
    if (query.charAt(0) === "?") query = query.slice(1);
    var params = new URLSearchParams(query);
    return sanitizeReturnPath(params.get(AUTH_RETURN_PARAM), fallback);
  }

  function getReturnPathFromLocation(loc, fallback) {
    var locationLike = loc || (typeof window !== "undefined" ? window.location : null);
    if (!locationLike) return sanitizeReturnPath(null, fallback);
    return getReturnPathFromSearch(locationLike.search || "", fallback);
  }

  function withReturnParam(href, returnPath, fallback) {
    var safe = sanitizeReturnPath(returnPath, fallback);
    var base = typeof window !== "undefined" && window.location
      ? window.location.href
      : "https://curesoullife.org/";
    var url;
    try {
      url = new URL(String(href), base);
    } catch (e) {
      return href;
    }
    url.searchParams.set(AUTH_RETURN_PARAM, safe);
    // Prefer path + search (+ hash) for same-origin relative feel when input was relative.
    if (/^https?:\/\//i.test(String(href)) === false) {
      return url.pathname + url.search + url.hash;
    }
    return url.toString();
  }

  function isAuthHref(href) {
    if (!href || href.charAt(0) === "#") return false;
    try {
      var base = typeof window !== "undefined" && window.location
        ? window.location.href
        : "https://curesoullife.org/";
      var url = new URL(String(href), base);
      return AUTH_PATH_RE.test(url.pathname);
    } catch (e) {
      return /(?:^|\/)(?:app\/)?(?:login|register)(?:\/|$)/i.test(String(href));
    }
  }

  function allowedReturnFromAuthHref(href) {
    try {
      var base = typeof window !== "undefined" && window.location
        ? window.location.href
        : "https://curesoullife.org/";
      var url = new URL(String(href), base);
      if (!url.searchParams.has(AUTH_RETURN_PARAM)) return null;
      var raw = url.searchParams.get(AUTH_RETURN_PARAM);
      if (!isAllowedReturnPath(raw)) return null;
      return sanitizeReturnPath(raw);
    } catch (e) {
      return null;
    }
  }

  function enhanceAuthLinks(root, returnPath, fallback) {
    var scope = root || (typeof document !== "undefined" ? document : null);
    if (!scope || !scope.querySelectorAll) return;
    var safe = sanitizeReturnPath(returnPath, fallback);
    var links = scope.querySelectorAll("a[href]");
    for (var i = 0; i < links.length; i += 1) {
      var link = links[i];
      var href = link.getAttribute("href");
      if (!isAuthHref(href)) continue;
      var existing = allowedReturnFromAuthHref(href);
      link.setAttribute("href", withReturnParam(href, existing || safe, fallback));
    }
  }

  function currentPageReturnPath(loc, fallback) {
    var locationLike = loc || (typeof window !== "undefined" ? window.location : null);
    if (!locationLike) return null;
    var path = (locationLike.pathname || "") + (locationLike.search || "");
    if (!isAllowedReturnPath(path)) return null;
    return sanitizeReturnPath(path, fallback);
  }

  function paintReturnPath(resolved) {
    if (typeof document === "undefined") return;
    var nodes = document.querySelectorAll("[data-auth-return-path]");
    for (var i = 0; i < nodes.length; i += 1) {
      nodes[i].textContent = resolved;
    }
  }

  function boot() {
    if (typeof document === "undefined") return;
    var onAuthPage = !!(document.body && document.body.getAttribute("data-auth-page") != null);
    var resolved;
    if (onAuthPage) {
      resolved = getReturnPathFromLocation();
      enhanceAuthLinks(document, resolved);
      paintReturnPath(resolved);
    } else {
      var fromPage = currentPageReturnPath();
      if (fromPage) enhanceAuthLinks(document, fromPage);
    }
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", boot);
    } else {
      boot();
    }
  }

  return {
    AUTH_RETURN_FALLBACK: AUTH_RETURN_FALLBACK,
    AUTH_RETURN_PARAM: AUTH_RETURN_PARAM,
    ALLOWED_PREFIXES: ALLOWED_PREFIXES.slice(),
    normalizeCandidate: normalizeCandidate,
    isAllowedReturnPath: isAllowedReturnPath,
    sanitizeReturnPath: sanitizeReturnPath,
    getReturnPathFromSearch: getReturnPathFromSearch,
    getReturnPathFromLocation: getReturnPathFromLocation,
    withReturnParam: withReturnParam,
    isAuthHref: isAuthHref,
    enhanceAuthLinks: enhanceAuthLinks,
    currentPageReturnPath: currentPageReturnPath,
    resolvePostAuthPath: sanitizeReturnPath,
    boot: boot
  };
});
