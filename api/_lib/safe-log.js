"use strict";

/** Never log OTPs, tokens, contacts, or health data. */
function safeLog(event, details) {
  const safe = details && typeof details === "object" ? Object.assign({}, details) : {};
  delete safe.otp;
  delete safe.code;
  delete safe.token;
  delete safe.play_url;
  delete safe.signedUrl;
  delete safe.signed_url;
  delete safe.storage_key;
  delete safe.streaming_file_key;
  delete safe.master_file_key;
  delete safe.cookie;
  delete safe.email;
  delete safe.mobile;
  delete safe.contact;
  delete safe.destination;
  delete safe.password;
  delete safe.password_hash;
  delete safe.supabaseUrl;
  delete safe.supabase_url;
  delete safe.supabaseAnonKey;
  delete safe.supabaseServiceRoleKey;
  delete safe.SUPABASE_URL;
  delete safe.SUPABASE_ANON_KEY;
  delete safe.SUPABASE_SERVICE_ROLE_KEY;
  delete safe.service_role;
  delete safe.anon_key;
  delete safe.SESSION_SECRET;
  delete safe.OTP_PEPPER;
  delete safe.CSRF_SECRET;
  // Check-in answers and scores must never reach Vercel logs.
  Object.keys(safe).forEach(function (k) {
    if (/^(answers?|option_value|scores?|domain_scores|score_display|responses?|band_label|band_key)$/i.test(k)) {
      delete safe[k];
    }
  });
  Object.keys(safe).forEach(function (k) {
    if (/secret|password|token|pepper|api_?key|service_role|anon_key/i.test(k)) {
      delete safe[k];
    }
  });
  // eslint-disable-next-line no-console
  console.info("[csl-auth]", event, safe);
}

module.exports = { safeLog };
