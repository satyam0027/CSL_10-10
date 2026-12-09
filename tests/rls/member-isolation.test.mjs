/**
 * Live RLS proof: member A cannot SELECT member B's rows.
 * Runs in-process via PGlite (no external DATABASE_URL required).
 */
import assert from "node:assert/strict";
import { describe, test, before } from "node:test";
import { asBypass, asMember, createMigratedDb } from "./pglite-harness.mjs";

const MEMBER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MEMBER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const EXPERT_E = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

/** @type {import('@electric-sql/pglite').PGlite} */
let db;

before(async () => {
  db = await createMigratedDb();

  await asBypass(db, async (client) => {
    await client.query(
      `INSERT INTO public.users (id, display_id, status)
       VALUES
         ($1::uuid, 'CSL-M-000001', 'active'),
         ($2::uuid, 'CSL-M-000002', 'active'),
         ($3::uuid, 'CSL-M-000003', 'active')`,
      [MEMBER_A, MEMBER_B, EXPERT_E]
    );
    await client.query(`SELECT setval('public.member_display_id_seq', 3, true)`);

    await client.query(
      `INSERT INTO public.verified_contacts (user_id, channel, value_normalized, is_primary)
       VALUES
         ($1::uuid, 'email', 'a@example.com', true),
         ($2::uuid, 'email', 'b@example.com', true),
         ($2::uuid, 'mobile', '+919999000002', true)`,
      [MEMBER_A, MEMBER_B]
    );

    await client.query(
      `INSERT INTO public.member_profiles (user_id, display_name)
       VALUES ($1::uuid, 'Member A'), ($2::uuid, 'Member B')`,
      [MEMBER_A, MEMBER_B]
    );

    await client.query(
      `INSERT INTO public.sessions (user_id, token_hash, expires_at)
       VALUES
         ($1::uuid, 'hash-a', now() + interval '1 day'),
         ($2::uuid, 'hash-b', now() + interval '1 day')`,
      [MEMBER_A, MEMBER_B]
    );

    await client.query(
      `INSERT INTO public.otp_challenges
         (user_id, channel, destination_hash, purpose, code_hash, expires_at)
       VALUES
         ($1::uuid, 'email', 'dest-a', 'login', 'otp-a', now() + interval '10 minutes'),
         ($2::uuid, 'email', 'dest-b', 'login', 'otp-b', now() + interval '10 minutes')`,
      [MEMBER_A, MEMBER_B]
    );

    await client.query(
      `INSERT INTO public.preferences (user_id, preference_key, preference_value)
       VALUES ($1::uuid, 'theme', '{"mode":"light"}'::jsonb),
              ($2::uuid, 'theme', '{"mode":"dark"}'::jsonb)`,
      [MEMBER_A, MEMBER_B]
    );

    await client.query(
      `INSERT INTO public.consent_records (user_id, purpose, policy_version)
       VALUES ($1::uuid, 'marketing', 'v1'), ($2::uuid, 'marketing', 'v1')`,
      [MEMBER_A, MEMBER_B]
    );

    await client.query(
      `INSERT INTO public.roles_permissions (user_id, role, permission)
       VALUES ($1::uuid, 'member', 'app.access'),
              ($2::uuid, 'member', 'app.access'),
              ($3::uuid, 'expert', 'expert.notes')`,
      [MEMBER_A, MEMBER_B, EXPERT_E]
    );

    await client.query(
      `INSERT INTO public.content_progress (user_id, content_kind, content_key, progress_pct)
       VALUES ($1::uuid, 'practice', 'breath-1', 10),
              ($2::uuid, 'practice', 'breath-1', 90)`,
      [MEMBER_A, MEMBER_B]
    );

    await client.query(
      `INSERT INTO public.assessment_records (user_id, assessment_key, answers)
       VALUES ($1::uuid, 'checkin-1', '{"mood":"calm"}'::jsonb),
              ($2::uuid, 'checkin-1', '{"mood":"private-b"}'::jsonb)`,
      [MEMBER_A, MEMBER_B]
    );

    await client.query(
      `INSERT INTO public.expert_appointments
         (member_user_id, expert_user_id, status)
       VALUES ($1::uuid, $3::uuid, 'scheduled'),
              ($2::uuid, $3::uuid, 'scheduled')`,
      [MEMBER_A, MEMBER_B, EXPERT_E]
    );

    await client.query(
      `INSERT INTO public.restricted_expert_records
         (member_user_id, expert_user_id, record_kind, body)
       VALUES ($1::uuid, $3::uuid, 'note', '{"n":"a"}'::jsonb),
              ($2::uuid, $3::uuid, 'note', '{"n":"secret-b"}'::jsonb)`,
      [MEMBER_A, MEMBER_B, EXPERT_E]
    );

    const entity = await client.query(
      `INSERT INTO public.legal_entities (code, legal_name, is_active)
       VALUES ('test-entity', 'Test Entity', true)
       RETURNING id`
    );
    const product = await client.query(
      `INSERT INTO public.products (sku, title, product_kind, is_published, legal_entity_id)
       VALUES ('course-1', 'Course One', 'course', true, $1::uuid)
       RETURNING id`,
      [entity.rows[0].id]
    );
    const productId = product.rows[0].id;

    await client.query(
      `INSERT INTO public.product_entitlements (user_id, product_id, source)
       VALUES ($1::uuid, $3::uuid, 'grant'), ($2::uuid, $3::uuid, 'grant')`,
      [MEMBER_A, MEMBER_B, productId]
    );

    await client.query(
      `INSERT INTO public.course_enrollments (user_id, product_id)
       VALUES ($1::uuid, $3::uuid), ($2::uuid, $3::uuid)`,
      [MEMBER_A, MEMBER_B, productId]
    );

    await client.query(
      `INSERT INTO public.program_enrollments (user_id, product_id)
       VALUES ($1::uuid, $3::uuid), ($2::uuid, $3::uuid)`,
      [MEMBER_A, MEMBER_B, productId]
    );

    await client.query(
      `INSERT INTO public.subscriptions (user_id, product_id, status)
       VALUES ($1::uuid, $3::uuid, 'active'), ($2::uuid, $3::uuid, 'active')`,
      [MEMBER_A, MEMBER_B, productId]
    );

    await client.query(
      `INSERT INTO public.orders_payments (user_id, status, amount_minor, currency)
       VALUES ($1::uuid, 'paid', 1000, 'INR'), ($2::uuid, 'paid', 9999, 'INR')`,
      [MEMBER_A, MEMBER_B]
    );

    await client.query(
      `INSERT INTO public.notification_preferences (user_id, daily_practice)
       VALUES ($1::uuid, true), ($2::uuid, false)`,
      [MEMBER_A, MEMBER_B]
    );

    await client.query(
      `INSERT INTO public.privacy_requests (user_id, request_kind)
       VALUES ($1::uuid, 'export'), ($2::uuid, 'erase')`,
      [MEMBER_A, MEMBER_B]
    );

    await client.query(
      `INSERT INTO public.audit_logs (subject_user_id, action)
       VALUES ($1::uuid, 'login'), ($2::uuid, 'login')`,
      [MEMBER_A, MEMBER_B]
    );
  });
});

async function countAs(memberId, sql, params = []) {
  return asMember(db, memberId, async (client) => {
    const res = await client.query(sql, params);
    return Number(res.rows[0].n);
  });
}

describe("RLS: one member cannot read another's rows", () => {
  test("users: A sees only self", async () => {
    const own = await countAs(MEMBER_A, `SELECT count(*)::int AS n FROM public.users WHERE id = $1::uuid`, [MEMBER_A]);
    const other = await countAs(MEMBER_A, `SELECT count(*)::int AS n FROM public.users WHERE id = $1::uuid`, [MEMBER_B]);
    assert.equal(own, 1);
    assert.equal(other, 0);
  });

  test("verified_contacts: A cannot read B", async () => {
    const other = await countAs(
      MEMBER_A,
      `SELECT count(*)::int AS n FROM public.verified_contacts WHERE user_id = $1::uuid`,
      [MEMBER_B]
    );
    assert.equal(other, 0);
  });

  test("member_profiles: A cannot read B", async () => {
    const other = await countAs(
      MEMBER_A,
      `SELECT count(*)::int AS n FROM public.member_profiles WHERE user_id = $1::uuid`,
      [MEMBER_B]
    );
    assert.equal(other, 0);
  });

  test("sessions: A cannot read B", async () => {
    const other = await countAs(
      MEMBER_A,
      `SELECT count(*)::int AS n FROM public.sessions WHERE user_id = $1::uuid`,
      [MEMBER_B]
    );
    assert.equal(other, 0);
  });

  test("otp_challenges: authenticated has no access (deny by default)", async () => {
    await assert.rejects(
      () =>
        asMember(db, MEMBER_A, (client) =>
          client.query(`SELECT count(*)::int AS n FROM public.otp_challenges`)
        ),
      /permission denied|otp_challenges/i
    );
  });

  test("preferences / consent / roles: A cannot read B", async () => {
    assert.equal(
      await countAs(MEMBER_A, `SELECT count(*)::int AS n FROM public.preferences WHERE user_id = $1::uuid`, [MEMBER_B]),
      0
    );
    assert.equal(
      await countAs(MEMBER_A, `SELECT count(*)::int AS n FROM public.consent_records WHERE user_id = $1::uuid`, [MEMBER_B]),
      0
    );
    assert.equal(
      await countAs(MEMBER_A, `SELECT count(*)::int AS n FROM public.roles_permissions WHERE user_id = $1::uuid`, [MEMBER_B]),
      0
    );
  });

  test("content_progress and assessment_records: A cannot read B", async () => {
    assert.equal(
      await countAs(MEMBER_A, `SELECT count(*)::int AS n FROM public.content_progress WHERE user_id = $1::uuid`, [MEMBER_B]),
      0
    );
    assert.equal(
      await countAs(MEMBER_A, `SELECT count(*)::int AS n FROM public.assessment_records WHERE user_id = $1::uuid`, [MEMBER_B]),
      0
    );
    const ownAssessment = await countAs(
      MEMBER_A,
      `SELECT count(*)::int AS n FROM public.assessment_records WHERE user_id = $1::uuid`,
      [MEMBER_A]
    );
    assert.equal(ownAssessment, 1);
  });

  test("expert_appointments / restricted_expert_records: A cannot read B's party rows", async () => {
    assert.equal(
      await countAs(
        MEMBER_A,
        `SELECT count(*)::int AS n FROM public.expert_appointments WHERE member_user_id = $1::uuid`,
        [MEMBER_B]
      ),
      0
    );
    assert.equal(
      await countAs(
        MEMBER_A,
        `SELECT count(*)::int AS n FROM public.restricted_expert_records WHERE member_user_id = $1::uuid`,
        [MEMBER_B]
      ),
      0
    );
  });

  test("entitlements, enrollments, subscriptions, orders: A cannot read B", async () => {
    for (const table of [
      "product_entitlements",
      "course_enrollments",
      "program_enrollments",
      "subscriptions",
      "orders_payments"
    ]) {
      const n = await countAs(
        MEMBER_A,
        `SELECT count(*)::int AS n FROM public.${table} WHERE user_id = $1::uuid`,
        [MEMBER_B]
      );
      assert.equal(n, 0, `${table} leaked B's row to A`);
    }
  });

  test("notification_preferences / privacy_requests / audit_logs: A cannot read B", async () => {
    assert.equal(
      await countAs(
        MEMBER_A,
        `SELECT count(*)::int AS n FROM public.notification_preferences WHERE user_id = $1::uuid`,
        [MEMBER_B]
      ),
      0
    );
    assert.equal(
      await countAs(
        MEMBER_A,
        `SELECT count(*)::int AS n FROM public.privacy_requests WHERE user_id = $1::uuid`,
        [MEMBER_B]
      ),
      0
    );
    assert.equal(
      await countAs(
        MEMBER_A,
        `SELECT count(*)::int AS n FROM public.audit_logs WHERE subject_user_id = $1::uuid`,
        [MEMBER_B]
      ),
      0
    );
  });

  test("orders_payments rejects card_number / cvv / upi_pin / bank_password metadata", async () => {
    await asBypass(db, async (client) => {
      for (const key of ["card_number", "cvv", "upi_pin", "bank_password"]) {
        await assert.rejects(
          () =>
            client.query(
              `INSERT INTO public.orders_payments (user_id, status, amount_minor, metadata)
               VALUES ($1::uuid, 'created', 1, jsonb_build_object($2::text, 'secret'))`,
              [MEMBER_A, key]
            ),
          /orders_payments_no_|check constraint/i
        );
      }
    });
  });

  test("display_id auto-assigns CSL-M-###### and is not the primary key", async () => {
    await asBypass(db, async (client) => {
      const res = await client.query(
        `INSERT INTO public.users (status) VALUES ('active') RETURNING id, display_id`
      );
      const row = res.rows[0];
      assert.match(row.display_id, /^CSL-M-\d{6}$/);
      assert.notEqual(row.id, row.display_id);
      assert.match(String(row.id), /^[0-9a-f-]{36}$/i);
    });
  });
});
