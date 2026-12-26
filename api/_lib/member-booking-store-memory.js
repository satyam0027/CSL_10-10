"use strict";

/**
 * In-memory twin of the member booking store. Booking rules that the database
 * enforces are copied here so HTTP tests behave like the real booking function.
 * The PGlite tests remain the proof that the SQL grid and outcomes match.
 */

const crypto = require("crypto");
const { findSlots } = require("./slot-finder");
const zoned = require("./zoned-time");
const { parseRange } = require("./admin-experts-service");

function copy(row) {
  return row ? JSON.parse(JSON.stringify(row)) : null;
}

function createMemoryMemberBookingStore(shared) {
  const admin = function () {
    return shared.expertsAdmin();
  };

  function appointments() {
    return shared._appointments || (shared._appointments = new Map());
  }

  function consents() {
    return shared._appointmentConsents || (shared._appointmentConsents = new Map());
  }

  function intake() {
    return shared._appointmentIntake || (shared._appointmentIntake = new Map());
  }

  function reminders() {
    return shared._appointmentReminders || (shared._appointmentReminders = new Map());
  }

  let bookChain = Promise.resolve();
  function withBookLock(fn) {
    const run = bookChain.then(fn, fn);
    bookChain = run.then(
      function () {},
      function () {}
    );
    return run;
  }

  function nextCode() {
    shared._appointmentCodeSeq = (shared._appointmentCodeSeq || 0) + 1;
    return "CSL-AP-" + String(shared._appointmentCodeSeq).padStart(6, "0");
  }

  function active(row, nowMs) {
    if (!row) return false;
    if (row.status === "confirmed") return true;
    if (row.status !== "held" || !row.hold_expires_at) return false;
    return Date.parse(row.hold_expires_at) > nowMs;
  }

  const api = {
    async listActiveExperts() {
      const rows = await admin().listExperts();
      return rows.filter(function (row) {
        return row.status === "active";
      });
    },

    getExpertById(id) {
      return admin().getExpertById(id);
    },

    getExpertByUserId(userId) {
      return admin().getExpertByUserId(userId);
    },

    async listVerifiedCredentials(expertId) {
      const rows = await admin().listCredentials(expertId);
      const today = new Date().toISOString().slice(0, 10);
      return rows.filter(function (row) {
        return row.verification_status === "verified" && (!row.valid_until || String(row.valid_until).slice(0, 10) >= today);
      });
    },

    async listActiveServices() {
      const experts = await this.listActiveExperts();
      const out = [];
      for (const expert of experts) {
        const services = await admin().listServices(expert.id);
        services.forEach(function (svc) {
          if (svc.is_active) out.push(svc);
        });
      }
      return out;
    },

    getServiceById(id) {
      return admin().getServiceById(id);
    },

    async listActiveRules(expertId) {
      const rows = await admin().listRules(expertId);
      return rows.filter(function (row) {
        return row.is_active !== false;
      });
    },

    async expertBusy(expertUserId, fromIso, toIso) {
      const from = Date.parse(fromIso);
      const to = Date.parse(toIso);
      const nowMs = Date.now();
      const out = [];
      appointments().forEach(function (row) {
        if (row.expert_user_id !== expertUserId || !active(row, nowMs)) return;
        const start = Date.parse(row.scheduled_start);
        const end = Date.parse(row.scheduled_end) + Number(row.buffer_minutes || 0) * 60000;
        if (start < to && from < end) {
          out.push({ busy_from: new Date(start).toISOString(), busy_to: new Date(end).toISOString(), busy_source: "booking" });
        }
      });
      const experts = await admin().listExperts();
      const expert = experts.find(function (row) {
        return row.user_id === expertUserId;
      });
      if (expert) {
        const blocks = await admin().listBlocks(expert.id);
        blocks.forEach(function (block) {
          if (block.status !== "requested" && block.status !== "approved") return;
          const range = parseRange(block.blocked) || {};
          const start = Date.parse(range.starts_at);
          const end = Date.parse(range.ends_at);
          if (Number.isFinite(start) && Number.isFinite(end) && start < to && from < end) {
            out.push({ busy_from: new Date(start).toISOString(), busy_to: new Date(end).toISOString(), busy_source: "block" });
          }
        });
      }
      return out;
    },

    async listFreeDayUsage(expertUserId, fromDay, toDay) {
      const out = [];
      appointments().forEach(function (row) {
        if (row.expert_user_id !== expertUserId || !row.is_free) return;
        if (["confirmed", "completed", "no_show"].indexOf(row.status) === -1) return;
        const day = row.local_day || "";
        if (day >= fromDay && day <= toDay) out.push(copy(row));
      });
      return out;
    },

    bookFreeWithRecords(input) {
      return withBookLock(function () {
        return bookNow(input);
      });
    },

    async claimConfirmation(appointmentId) {
      const key = appointmentId + ":confirmation";
      if (reminders().has(key)) return false;
      reminders().set(key, { appointment_id: appointmentId, reminder_kind: "confirmation", in_app_sent: false });
      return true;
    },

    async markConfirmationInApp(appointmentId) {
      const row = reminders().get(appointmentId + ":confirmation");
      if (row) row.in_app_sent = true;
    }
  };

  async function bookNow(input) {
      if (!input.termsAccepted || !input.emergencyAccepted) return { outcome: "consent_required" };
      if (!/^[a-z0-9][a-z0-9._-]{0,39}$/.test(String(input.copyVersion || ""))) return { outcome: "invalid_request" };
      if (input.preferredLanguage !== "en" && input.preferredLanguage !== "hi") return { outcome: "intake_invalid" };
      const purpose = input.purposeText == null ? "" : String(input.purposeText).trim();
      if (purpose.length > 300 || /<\s*[A-Za-z!/]/.test(purpose)) return { outcome: "intake_invalid" };
      if (input.experienceLevel && ["none", "beginner", "regular", "advanced"].indexOf(input.experienceLevel) === -1) {
        return { outcome: "intake_invalid" };
      }
      const allowed = ["recent_injury_or_surgery", "pregnancy", "ongoing_medical_care", "prefer_to_discuss"];
      const flags = input.safetyFlags || [];
      if (!flags.every(function (flag) { return allowed.indexOf(flag) !== -1; })) return { outcome: "intake_invalid" };
      if (!zoned.isIanaZone(input.memberTimezone)) return { outcome: "invalid_timezone" };
      if (!/^[A-Za-z0-9_-]{16,80}$/.test(String(input.requestKey || ""))) return { outcome: "invalid_request" };

      const prior = Array.from(appointments().values()).find(function (row) {
        return row.member_user_id === input.memberUserId && row.request_key === input.requestKey;
      });
      if (prior) {
        return {
          outcome: "duplicate_request",
          appointment_id: prior.id,
          display_code: prior.display_code,
          appointment_status: prior.status,
          hold_expires_at: prior.hold_expires_at || null
        };
      }

      const svc = await admin().getServiceById(input.serviceId);
      const expert = svc ? await admin().getExpertById(svc.expert_id) : null;
      if (!svc || !svc.is_active || !expert || expert.status !== "active") return { outcome: "service_unavailable" };
      if (!svc.is_free) return { outcome: "service_not_free" };
      if (expert.user_id === input.memberUserId) return { outcome: "invalid_request" };
      const settings = await admin().getSettings();
      if (svc.service_kind === "medical" && !settings.medical_enabled) return { outcome: "medical_unavailable" };

      const startMs = Date.parse(input.startsAt);
      if (!Number.isFinite(startMs)) return { outcome: "invalid_request" };
      const cutoff = svc.booking_cutoff_minutes == null ? settings.booking_cutoff_minutes : svc.booking_cutoff_minutes;
      const windowDays = svc.booking_window_days == null ? settings.booking_window_days : svc.booking_window_days;
      const nowMs = Date.now();
      if (startMs < nowMs + cutoff * 60000 || startMs > nowMs + windowDays * 86400000) {
        return { outcome: "outside_booking_window" };
      }

      const rules = await api.listActiveRules(expert.id);
      const day = zoned.formatInZone(new Date(startMs).toISOString(), expert.timezone);
      const grid = findSlots({
        rules: rules,
        durationMinutes: svc.duration_minutes,
        bufferMinutes: svc.buffer_minutes,
        slotKind: "free",
        fromDate: day.date,
        toDate: day.date,
        nowMs: nowMs,
        cutoffMinutes: cutoff,
        windowDays: windowDays,
        expertTimezone: expert.timezone,
        busy: []
      });
      if (!grid.some(function (slot) { return slot.starts_at === new Date(startMs).toISOString(); })) {
        return { outcome: "outside_availability" };
      }

      const endMs = startMs + svc.duration_minutes * 60000;
      const occupiedUntil = endMs + svc.buffer_minutes * 60000;
      const busy = await api.expertBusy(expert.user_id, new Date(startMs).toISOString(), new Date(occupiedUntil).toISOString());
      if (busy.some(function (row) {
        return startMs < Date.parse(row.busy_to) && Date.parse(row.busy_from) < occupiedUntil;
      })) {
        return { outcome: "slot_taken" };
      }

      const mine = Array.from(appointments().values()).filter(function (row) {
        return row.member_user_id === input.memberUserId;
      });
      if (mine.some(function (row) { return row.is_free && (row.status === "held" || row.status === "confirmed"); })) {
        return { outcome: "active_free_booking_exists" };
      }
      const used = mine.filter(function (row) {
        return row.is_free && row.category === svc.category && ["confirmed", "completed", "no_show"].indexOf(row.status) !== -1;
      }).length;
      const noShows = mine.filter(function (row) {
        return row.is_free && row.category === svc.category && row.status === "no_show";
      }).length;
      const allowance = settings.free_sessions_per_category + Math.min(noShows, settings.free_no_show_rebookings);
      if (used >= allowance) return { outcome: "free_quota_used" };

      const dayCount = Array.from(appointments().values()).filter(function (row) {
        return (
          row.expert_user_id === expert.user_id &&
          row.is_free &&
          row.local_day === day.date &&
          ["confirmed", "completed", "no_show"].indexOf(row.status) !== -1
        );
      }).length;
      if (dayCount >= settings.free_daily_limit_per_expert) return { outcome: "daily_free_limit_reached" };

      const id = crypto.randomUUID();
      const row = {
        id: id,
        display_code: nextCode(),
        member_user_id: input.memberUserId,
        expert_user_id: expert.user_id,
        service_id: svc.id,
        category: svc.category,
        service_kind: svc.service_kind,
        is_free: true,
        status: "confirmed",
        scheduled_start: new Date(startMs).toISOString(),
        scheduled_end: new Date(endMs).toISOString(),
        buffer_minutes: svc.buffer_minutes,
        member_timezone: input.memberTimezone,
        expert_timezone: expert.timezone,
        timezone: input.memberTimezone,
        request_key: input.requestKey,
        local_day: day.date,
        hold_expires_at: null,
        meeting_url: null,
        member_summary: null,
        member_summary_shared_at: null,
        confirmed_at: new Date().toISOString(),
        completed_at: null,
        cancelled_at: null,
        cancel_reason_code: null
      };
      appointments().set(id, row);
      consents().set(id + ":booking_terms", { appointment_id: id, member_user_id: input.memberUserId, consent_kind: "booking_terms" });
      consents().set(id + ":emergency_notice", { appointment_id: id, member_user_id: input.memberUserId, consent_kind: "emergency_notice" });
      intake().set(id, {
        appointment_id: id,
        member_user_id: input.memberUserId,
        preferred_language: input.preferredLanguage,
        purpose_text: purpose || null,
        experience_level: input.experienceLevel || null,
        safety_flags: flags.slice()
      });
      return {
        outcome: "confirmed",
        appointment_id: id,
        display_code: row.display_code,
        appointment_status: "confirmed",
        hold_expires_at: null
      };
  }

  return api;
}

module.exports = { createMemoryMemberBookingStore };
