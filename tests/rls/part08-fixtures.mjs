/**
 * Part 8 PGlite fixtures: synthetic users, the three "zz ... (TEST)" experts, their
 * services and weekly hours, plus helpers that call the booking functions as
 * service_role (the role the API uses).
 */

export const TZ = "Asia/Kolkata";

/** Deterministic synthetic ids: u(1) -> 00000000-0000-4000-8000-000000000001 */
export function u(n) {
  return "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
}

export const ADMIN = u(900);
export const EXPERT_YOGA = u(901);
export const EXPERT_AYUR = u(902);
export const EXPERT_DOC = u(903);

/** A request key in the format the database accepts (16-80 chars). */
export function key(label) {
  return ("rk-" + label + "-0000000000000000").replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 60);
}

/**
 * Weekly hours are 07:30-22:00 IST (02:00-16:30 UTC). Slot grid = start_local + n * (duration + buffer):
 * free services (30 + 10) start every 40 minutes from 02:00 UTC (10:00, 10:40, 11:20, 12:00 ... UTC);
 * the paid service (30 + 0) starts every 30 minutes (10:00, 10:30, 11:00 ... UTC).
 */
export const RULE_START_LOCAL = "07:30";
export const RULE_END_LOCAL = "22:00";

/** UTC ISO time `day` days from today at hour:minute:second UTC. */
export function slot(day, hour, minute = 0, second = 0) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + day);
  d.setUTCHours(hour, minute, second, 0);
  return d.toISOString();
}

/** Run fn inside a transaction as service_role (row security bypassed, grants enforced). */
export async function asService(db, fn) {
  await db.exec("BEGIN");
  try {
    await db.exec("SET LOCAL ROLE service_role");
    const result = await fn(db);
    await db.exec("COMMIT");
    return result;
  } catch (err) {
    await db.exec("ROLLBACK");
    throw err;
  }
}

/** Expect fn to fail with the given SQLSTATE (and optional message part). */
export async function expectSqlError(fn, code, messagePart) {
  let caught = null;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  if (!caught) throw new Error("expected SQL error " + code + " but the statement succeeded");
  if (caught.code !== code) {
    throw new Error("expected SQL error " + code + " but got " + caught.code + ": " + caught.message);
  }
  if (messagePart && !String(caught.message).includes(messagePart) && caught.constraint !== messagePart) {
    throw new Error("expected error mentioning " + messagePart + " but got: " + caught.message);
  }
  return caught;
}

export async function addUsers(db, ids) {
  for (const id of ids) {
    const n = parseInt(id.slice(-6), 10);
    await db.query(
      `INSERT INTO public.users (id, display_id, status) VALUES ($1::uuid, $2, 'active')
       ON CONFLICT (id) DO NOTHING`,
      [id, "CSL-M-" + String(500000 + n).padStart(6, "0")]
    );
  }
}

async function insertExpert(db, userId, slug, name, categories) {
  const res = await db.query(
    `INSERT INTO public.experts
       (user_id, slug, display_name, categories, languages, timezone, status, verified_by, verified_at, is_test)
     VALUES ($1::uuid, $2, $3, $4::text[], ARRAY['en','hi'], $5, 'active', $6::uuid, now(), true)
     RETURNING id`,
    [userId, slug, name, categories, TZ, ADMIN]
  );
  const expertId = res.rows[0].id;
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    await db.query(
      `INSERT INTO public.expert_availability_rules (expert_id, weekday, start_local, end_local, timezone, slot_kind)
       VALUES ($1::uuid, $2, $3::time, $4::time, $5, 'any')`,
      [expertId, weekday, RULE_START_LOCAL, RULE_END_LOCAL, TZ]
    );
  }
  return expertId;
}

async function insertService(db, expertId, code, fields) {
  const res = await db.query(
    `INSERT INTO public.expert_services
       (service_code, expert_id, category, service_kind, title, duration_minutes, buffer_minutes,
        is_free, fee_paise, fee_approved, legal_entity_id, is_active)
     VALUES ($1, $2::uuid, $3, $4, $5, $10, $11, $6, $7, $8, $9::uuid, true)
     RETURNING id`,
    [
      code,
      expertId,
      fields.category,
      fields.kind || "wellness",
      fields.title,
      fields.isFree,
      fields.isFree ? null : 50000,
      !fields.isFree,
      fields.legalEntityId || null,
      fields.duration || 30,
      fields.buffer === undefined ? 10 : fields.buffer
    ]
  );
  return res.rows[0].id;
}

/** Seeds the Part 8 test world. Runs as superuser (seed only). */
export async function seedPart08(db, memberIds) {
  await db.exec("RESET ROLE");
  await addUsers(db, [ADMIN, EXPERT_YOGA, EXPERT_AYUR, EXPERT_DOC].concat(memberIds));

  const entity = await db.query(
    `INSERT INTO public.legal_entities (code, legal_name, is_active)
     VALUES ('zz-p8-test-entity', 'zz Test Entity (TEST)', true) RETURNING id`
  );
  const legalEntityId = entity.rows[0].id;

  const yogaId = await insertExpert(db, EXPERT_YOGA, "zz-yoga-expert", "zz Yoga Expert (TEST)", ["yoga"]);
  const ayurId = await insertExpert(db, EXPERT_AYUR, "zz-ayurveda-educator", "zz Ayurveda Educator (TEST)", ["ayurveda"]);
  const docId = await insertExpert(db, EXPERT_DOC, "zz-ayurveda-doctor", "zz Ayurveda Doctor (TEST)", ["ayurveda"]);

  await db.query(
    `INSERT INTO public.expert_credentials
       (expert_id, credential_kind, title, issuing_authority, registration_number, verification_status, verified_by, verified_at)
     VALUES ($1::uuid, 'registration', 'zz Registration (TEST)', 'zz Board (TEST)', 'ZZ-TEST-0001', 'verified', $2::uuid, now())`,
    [docId, ADMIN]
  );
  await db.query(`UPDATE public.experts SET is_registered_practitioner = true WHERE id = $1::uuid`, [docId]);

  const services = {
    yogaFree: await insertService(db, yogaId, "zz-yoga-free", { category: "yoga", title: "zz Yoga free (TEST)", isFree: true }),
    yogaPaid: await insertService(db, yogaId, "zz-yoga-paid", {
      category: "yoga",
      title: "zz Yoga paid (TEST)",
      isFree: false,
      buffer: 0,
      legalEntityId
    }),
    ayurFree: await insertService(db, ayurId, "zz-ayur-free", { category: "ayurveda", title: "zz Ayurveda free (TEST)", isFree: true }),
    docMedical: await insertService(db, docId, "zz-ayur-medical", {
      category: "ayurveda",
      kind: "medical",
      title: "zz Ayurveda medical (TEST)",
      isFree: true
    })
  };

  return { legalEntityId, experts: { yoga: yogaId, ayur: ayurId, doc: docId }, services };
}

async function callBooking(db, fnName, member, serviceId, startIso, requestKey, opts) {
  const o = opts || {};
  const res = await db.query(
    `SELECT * FROM public.${fnName}($1::uuid, $2::uuid, $3::timestamptz, $4, $5, $6, $7)`,
    [member, serviceId, startIso, o.timezone || TZ, requestKey, o.country || null, !!o.declared]
  );
  return res.rows[0];
}

/** Free booking as service_role, in its own transaction. */
export function bookFree(db, member, serviceId, startIso, requestKey, opts) {
  return asService(db, (c) => callBooking(c, "appointment_book_free", member, serviceId, startIso, requestKey, opts));
}

/** Paid hold as service_role, in its own transaction. */
export function holdPaid(db, member, serviceId, startIso, requestKey, opts) {
  return asService(db, (c) => callBooking(c, "appointment_hold_paid", member, serviceId, startIso, requestKey, opts));
}

/** Same call without an explicit transaction (each statement commits on its own). */
export function bookFreeAuto(db, member, serviceId, startIso, requestKey, opts) {
  return callBooking(db, "appointment_book_free", member, serviceId, startIso, requestKey, opts);
}

export async function setStatus(db, appointmentId, status, extra) {
  await db.exec("RESET ROLE");
  const sets = ["status = $2"];
  if (status === "no_show") sets.push("no_show_at = now()");
  if (status === "completed") sets.push("completed_at = now()");
  if (status === "cancelled") sets.push("cancelled_at = now(), cancelled_by_kind = 'member', cancel_reason_code = 'member_request'");
  if (extra) sets.push(extra);
  await db.query(`UPDATE public.expert_appointments SET ${sets.join(", ")} WHERE id = $1::uuid`, [appointmentId, status]);
}
