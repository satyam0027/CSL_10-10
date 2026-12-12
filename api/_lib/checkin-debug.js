"use strict";

const { isTestAppEnv } = require("./env");
const { safeLog } = require("./safe-log");

/**
 * Yes/no diagnostics for the check-in. Never contains ids, cookie values,
 * answers or scores. Returned to the browser ONLY when APP_ENV=test (and not
 * production); in every other environment this returns undefined.
 */
function testDebug(env, facts) {
  if (!isTestAppEnv(env)) return undefined;
  const f = facts || {};
  return {
    reason: String(f.reason || "unknown").slice(0, 60),
    signedIn: !!f.signedIn,
    hasGuestCookie: !!f.hasGuestCookie,
    attemptFound: !!f.attemptFound,
    hasScore: !!f.hasScore
  };
}

/** Server log for every refusal on the result route (codes and flags only). */
function logResultDenied(status, error, facts) {
  const f = facts || {};
  safeLog("checkin_result_denied", {
    status: status,
    error: String(error || "unknown").slice(0, 60),
    reason: String(f.reason || error || "unknown").slice(0, 60),
    signedIn: !!f.signedIn,
    hasGuestCookie: !!f.hasGuestCookie,
    attemptFound: !!f.attemptFound,
    hasScore: !!f.hasScore
  });
}

module.exports = { testDebug, logResultDenied };
