"use strict";

const { parseCookies } = require("./http");
const { CHECKIN_GUEST_COOKIE } = require("./checkin-cookie");
const { createCheckinService } = require("./checkin-service");
const { createClient } = require("@supabase/supabase-js");

/**
 * After login/register: attach guest check-in attempt(s) for the HttpOnly cookie.
 * Never throws to the auth caller — attach failures must not block sign-in.
 */
async function maybeAttachCheckinGuest(req, env, userId) {
  if (!userId || !env || !env.supabaseUrl || !env.supabaseServiceRoleKey) {
    return { attached: 0 };
  }
  const cookies = parseCookies(req);
  const guestToken = cookies[CHECKIN_GUEST_COOKIE] || null;
  if (!guestToken) return { attached: 0 };

  try {
    const db = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const checkin = createCheckinService({ db: db, env: env });
    return await checkin.attachGuestAttemptsToUser(userId, guestToken);
  } catch (_err) {
    return { attached: 0, error: "attach_failed" };
  }
}

module.exports = { maybeAttachCheckinGuest };
