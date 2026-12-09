"use strict";

/** Simple in-memory sliding window. Fine for single-instance / soft limits. */
function createRateLimiter(options) {
  const windowMs = options.windowMs;
  const max = options.max;
  const hits = new Map();

  function prune(key, now) {
    const recent = (hits.get(key) || []).filter(function (t) {
      return now - t < windowMs;
    });
    hits.set(key, recent);
    return recent;
  }

  return {
    check(key) {
      const now = Date.now();
      const recent = prune(String(key), now);
      if (recent.length >= max) {
        return {
          limited: true,
          retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000))
        };
      }
      return { limited: false, remaining: max - recent.length };
    },
    hit(key) {
      const now = Date.now();
      const recent = prune(String(key), now);
      recent.push(now);
      hits.set(String(key), recent);
      return {
        limited: recent.length > max,
        count: recent.length,
        retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000))
      };
    },
    reset() {
      hits.clear();
    },
    _hits: hits
  };
}

module.exports = { createRateLimiter };
