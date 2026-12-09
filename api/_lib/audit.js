"use strict";

const { safeLog } = require("./safe-log");

/**
 * Write an audit row without OTPs, tokens, contacts or health payloads.
 */
async function writeAudit(store, input) {
  const details = input.details && typeof input.details === "object" ? Object.assign({}, input.details) : {};
  delete details.otp;
  delete details.code;
  delete details.token;
  delete details.email;
  delete details.mobile;
  delete details.contact;
  delete details.destination;
  delete details.new_email;
  delete details.old_email;

  safeLog("audit:" + String(input.action || "event"), {
    resource_type: input.resource_type || null,
    subject: input.subject_user_id ? "set" : null
  });

  if (!store || !store.writeAuditLog) return null;
  return store.writeAuditLog({
    actor_user_id: input.actor_user_id || null,
    subject_user_id: input.subject_user_id || null,
    action: String(input.action || "event").slice(0, 120),
    resource_type: input.resource_type ? String(input.resource_type).slice(0, 80) : null,
    resource_id: input.resource_id || null,
    details: details
  });
}

module.exports = { writeAudit };
