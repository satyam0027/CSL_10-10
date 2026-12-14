"use strict";

const { createClient } = require("@supabase/supabase-js");

let cachedDb = null;
let cachedDbKey = "";

/** Server-only service-role client (never exposed to the browser). */
function serviceDb(env) {
  if (!env || !env.supabaseUrl || !env.supabaseServiceRoleKey) return null;
  const key = env.supabaseUrl + "|" + env.supabaseServiceRoleKey;
  if (cachedDb && cachedDbKey === key) return cachedDb;
  cachedDb = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  cachedDbKey = key;
  return cachedDb;
}

module.exports = { serviceDb };
