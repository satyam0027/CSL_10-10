/**
 * Part 8 Step 2 — /api/admin/experts over the real admin catch-all (real OTP
 * sign-in, staff two-step, CSRF) and the memory store. A spy on the store proves
 * nothing is read before the permission check.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { httpHarness } from "../helpers/admin-http.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const route = require("../../api/_routes/admin/experts.js");
const { requirePermission } = require("../../api/_lib/authorize.js");
const service = require("../../api/_lib/admin-experts-service.js");
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");

const SPY = ["expertsAdmin", "findVerifiedContactByEmail", "writeAuditLog"];
const RANDOM_ID = "11111111-2222-4333-8444-555555555555";
const ALLOWED = {
  "admin:expert_ops": ["expert_ops", "owner"],
  "admin:scheduling": ["scheduling", "owner"],
  "admin:owner": ["owner"]
};
const PERSONAS = {
  expert_ops: "admin:expert_ops",
  scheduling: "admin:scheduling",
  owner: "admin:owner",
  support: "admin:support",
  finance: "admin:finance",
  content: "admin:content",
  privacy: "admin:privacy",
  staff: "staff",
  expert: "expert",
  expert_with_owner: ["admin:owner", "expert"],
  expert_with_ops: ["admin:expert_ops", "expert"]
};
const GETS = [
  [{}, "admin:expert_ops|admin:scheduling"],
  [{ id: RANDOM_ID }, "admin:expert_ops|admin:scheduling"],
  [{ view: "legal_entities" }, "admin:expert_ops"],
  [{ view: "settings" }, "admin:owner"]
];

function get(h, token, query) {
  const qs = new URLSearchParams(query || {}).toString();
  return h.call({ method: "GET", token, url: "/api/admin/experts" + (qs ? "?" + qs : ""), query: Object.assign({ path: ["experts"] }, query) });
}

function post(h, token, body, extra) {
  return h.call(Object.assign({ method: "POST", token, url: "/api/admin/experts", query: { path: ["experts"] }, body }, extra || {}));
}

function probeBody(action) {
  return { action, id: RANDOM_ID, expert_id: RANDOM_ID, member_email: "nobody@curesoullife.test", fields: {}, status: "active", active: true, block_kind: "leave", starts_at: "2027-01-04T10:00", ends_at: "2027-01-04T11:00" };
}

function allowedPersonas(permissionSpec) {
  const out = new Set();
  permissionSpec.split("|").forEach((p) => ALLOWED[p].forEach((x) => out.add(x)));
  return out;
}

async function personas(h) {
  const out = {};
  for (const [key, role] of Object.entries(PERSONAS)) {
    out[key] = await h.user("zz-" + key.replace(/_/g, "-") + ".experts@curesoullife.test", role, true);
  }
  return out;
}

/** An owner, an expert_ops admin and a scheduling admin, plus member accounts to link. */
async function team(h) {
  return {
    owner: await h.user("zz-owner.team@curesoullife.test", "admin:owner", true),
    ops: await h.user("zz-ops.team@curesoullife.test", "admin:expert_ops", true),
    ops2: await h.user("zz-ops2.team@curesoullife.test", "admin:expert_ops", true),
    sched: await h.user("zz-sched.team@curesoullife.test", "admin:scheduling", true),
    memberA: await h.user("zz-member-a.team@curesoullife.test", null, false),
    memberB: await h.user("zz-member-b.team@curesoullife.test", null, false)
  };
}

const PROFILE = {
  display_name: "Asha Example",
  slug: "asha-example",
  professional_title: "Yoga teacher",
  bio_markdown: "Teaches **gentle** yoga.",
  languages: ["en", "hi"],
  categories: ["yoga", "ayurveda"],
  timezone: "Asia/Kolkata"
};

async function createExpert(h, t, email, fields) {
  const r = await post(h, t.ops.token, { action: "create_expert", member_email: email, fields: Object.assign({}, PROFILE, fields || {}) });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.expert;
}

async function verifiedCredential(h, t, expertId, kind) {
  const fields =
    kind === "registration"
      ? { credential_kind: "registration", title: "Practitioner registration", issuing_authority: "State board", registration_number: "REG-1" }
      : { credential_kind: "qualification", title: "Teaching qualification" };
  const added = await post(h, t.ops.token, { action: "add_credential", expert_id: expertId, fields });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  const verified = await post(h, t.ops2.token, { action: "verify_credential", id: added.body.credential.id });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  return verified.body;
}

async function detail(h, token, id) {
  const r = await get(h, token, { id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}

describe("authorize: the expert role never reaches a non-expert permission", () => {
  const actor = (roles, subs) => ({ user: { id: "u" }, roles: roles.concat("free_member"), admin_sub_roles: subs, mfa_verified: true });

  test("an owner who also holds the expert role is refused admin and staff permissions", () => {
    const a = actor(["admin", "expert"], ["owner"]);
    for (const p of ["admin:owner", "admin:expert_ops", "admin:scheduling", "admin:members", "module:edit", "ip:manage", "practice:edit"]) {
      assert.equal(requirePermission(a, p).status, 403, p);
    }
    assert.equal(requirePermission(a, "expert:calendar"), null, "expert-only permissions still work");
    assert.equal(requirePermission(a, "member:read_own"), null);
  });

  test("the same owner without the expert role keeps every admin permission", () => {
    const a = actor(["admin"], ["owner"]);
    for (const p of ["admin:owner", "admin:expert_ops", "admin:scheduling"]) assert.equal(requirePermission(a, p), null, p);
    assert.equal(requirePermission(a, "expert:calendar").status, 403, "and expert permissions stay expert-only");
  });
});

describe("HTTP /api/admin/experts — permission before any data", () => {
  test("signed out: 401 on every GET and POST; nothing read", async () => {
    const h = await httpHarness({ spy: SPY });
    for (const [query] of GETS) assert.equal((await get(h, null, query)).status, 401, JSON.stringify(query));
    for (const action of route.ACTIONS) assert.equal((await post(h, null, probeBody(action))).status, 401, action);
    assert.deepEqual(h.calls, []);
  });

  test("a member and an expert_ops admin without two-step are refused; nothing read", async () => {
    const h = await httpHarness({ spy: SPY });
    const member = await h.user("zz-member.experts@curesoullife.test", null, false);
    const noMfa = await h.user("zz-ops-nomfa.experts@curesoullife.test", "admin:expert_ops", false);
    h.calls.length = 0;
    for (const [query] of GETS) {
      const m = await get(h, member.token, query);
      assert.equal(m.status, 403);
      assert.equal(m.body.error, "forbidden");
      const n = await get(h, noMfa.token, query);
      assert.equal(n.status, 403);
      assert.equal(n.body.error, "mfa_required");
    }
    for (const action of route.ACTIONS) {
      assert.equal((await post(h, member.token, probeBody(action))).status, 403, action);
      assert.equal((await post(h, noMfa.token, probeBody(action))).body.error, "mfa_required", action);
    }
    assert.deepEqual(h.calls, []);
  });

  test("every GET view and every action, for every persona: allowed or 403 with nothing read", async () => {
    const h = await httpHarness({ spy: SPY });
    const people = await personas(h);
    for (const [key, who] of Object.entries(people)) {
      for (const [query, spec] of GETS) {
        h.calls.length = 0;
        const r = await get(h, who.token, query);
        if (allowedPersonas(spec).has(key)) {
          assert.notEqual(r.status, 403, key + " GET " + JSON.stringify(query) + " " + JSON.stringify(r.body));
          assert.ok(r.status < 500 && r.status !== 401, key + " GET " + JSON.stringify(query) + " " + r.status);
        } else {
          assert.equal(r.status, 403, key + " GET " + JSON.stringify(query));
          assert.equal(r.body.error, "forbidden");
          assert.deepEqual(h.calls, [], key + " GET " + JSON.stringify(query) + " read data");
        }
      }
      for (const action of route.ACTIONS) {
        h.calls.length = 0;
        const r = await post(h, who.token, probeBody(action));
        if (allowedPersonas(route.ACTION_PERMISSIONS[action]).has(key)) {
          assert.notEqual(r.status, 403, key + " " + action + " " + JSON.stringify(r.body));
          assert.ok(r.status < 500, key + " " + action + " " + r.status);
        } else {
          assert.equal(r.status, 403, key + " " + action);
          assert.equal(r.body.error, "forbidden", key + " " + action);
          assert.deepEqual(h.calls, [], key + " " + action + " read data before the permission check");
        }
      }
    }
  });

  test("the action table: expert_ops edits, scheduling blocks, owner approves fees and settings", () => {
    const by = {};
    Object.entries(route.ACTION_PERMISSIONS).forEach(([a, p]) => (by[p] = (by[p] || []).concat(a)));
    assert.deepEqual(by["admin:scheduling"].sort(), ["add_block", "approve_block", "cancel_block"]);
    assert.deepEqual(by["admin:owner"].sort(), ["approve_fee", "update_settings"]);
    assert.equal(by["admin:expert_ops"].length, 15);
    assert.equal(Object.keys(by).length, 3, "no other permission is used");
    assert.deepEqual(route.VIEWS, { legal_entities: "admin:expert_ops", settings: "admin:owner" });
    assert.equal(route.ACTIONS.some((a) => /medical|retention|signoff|role/.test(a)), false, "no medical switch, retention or role action exists");
  });

  test("CSRF is required on POST; an unknown action is 400; GET of an unknown or malformed id is the same 404", async () => {
    const h = await httpHarness({ spy: SPY });
    const ops = await h.user("zz-ops.csrf@curesoullife.test", "admin:expert_ops", true);
    h.calls.length = 0;
    const noCsrf = await post(h, ops.token, probeBody("create_expert"), { csrf: false });
    assert.equal(noCsrf.status, 403);
    assert.deepEqual(h.calls, []);
    assert.equal((await post(h, ops.token, { action: "delete_expert" })).status, 400);
    const unknown = await get(h, ops.token, { id: RANDOM_ID });
    const malformed = await get(h, ops.token, { id: "not-an-id" });
    assert.equal(unknown.status, 404);
    assert.deepEqual(malformed.body, unknown.body);
    assert.equal((await get(h, ops.token, { view: "everything" })).status, 400);
  });

  test("detail sections follow the caller's permission: scheduling sees blocks only, expert_ops no blocks", async () => {
    const h = await httpHarness();
    const t = await team(h);
    const e = await createExpert(h, t, "zz-member-a.team@curesoullife.test");
    const ops = await detail(h, t.ops.token, e.id);
    assert.ok(Array.isArray(ops.credentials) && Array.isArray(ops.services) && Array.isArray(ops.rules));
    assert.equal("blocks" in ops, false);
    assert.deepEqual(ops.capabilities, { expert_ops: true, scheduling: false, owner: false });
    const sched = await detail(h, t.sched.token, e.id);
    assert.ok(Array.isArray(sched.blocks));
    for (const k of ["credentials", "services", "rules", "member"]) assert.equal(k in sched, false, k);
    const owner = await detail(h, t.owner.token, e.id);
    for (const k of ["credentials", "services", "rules", "blocks"]) assert.ok(Array.isArray(owner[k]), k);
  });

  test("function count stays at 9 (limit 12); experts lives in the admin catch-all with no rewrite", () => {
    const apiDir = path.join(root, "api");
    const found = [];
    (function walk(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith("_") || entry.name.startsWith(".")) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(m?js|ts)$/.test(entry.name)) found.push(path.relative(apiDir, full).replace(/\\/g, "/"));
      }
    })(apiDir);
    assert.equal(found.length, 9, found.join(", "));
    const catchAll = fs.readFileSync(path.join(root, "api/admin/[...path].js"), "utf8");
    assert.match(catchAll, /experts: require\("\.\.\/_routes\/admin\/experts"\)/);
    const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
    assert.equal(JSON.stringify(vercel).includes("admin/experts"), false, "one segment needs no rewrite");
    assert.equal("buildCommand" in vercel, false);
  });

  test("query.path as array, string or absent reaches the experts route; deeper paths 404", async () => {
    const h = await httpHarness();
    const ops = await h.user("zz-ops.route@curesoullife.test", "admin:expert_ops", true);
    for (const query of [{ path: ["experts"] }, { path: "experts" }, {}]) {
      const r = await h.call({ method: "GET", token: ops.token, url: "/api/admin/experts", query });
      assert.equal(r.status, 200, JSON.stringify(query) + " " + JSON.stringify(r.body));
      assert.ok(Array.isArray(r.body.experts));
    }
    const deeper = await h.call({ method: "GET", token: ops.token, url: "/api/admin/experts/x", query: { path: ["experts", "x"] } });
    assert.equal(deeper.status, 404);
  });
});

describe("experts: linking, status and the verifier rule", () => {
  test("lookup shows role and two-step status and the owner note; never creates an account", async () => {
    const h = await httpHarness();
    const t = await team(h);
    const usersBefore = (await h.store.findVerifiedContactByEmail("zz-nobody.team@curesoullife.test")) || null;
    const missing = await post(h, t.ops.token, { action: "lookup_member", member_email: "zz-nobody.team@curesoullife.test" });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error, "member_not_found");
    assert.equal(await h.store.findVerifiedContactByEmail("zz-nobody.team@curesoullife.test"), usersBefore);
    const found = await post(h, t.ops.token, { action: "lookup_member", member_email: "ZZ-Member-A.team@curesoullife.test" });
    assert.equal(found.status, 200);
    assert.deepEqual(
      { role: found.body.member.has_expert_role, mfa: found.body.member.mfa_enrolled, linked: found.body.member.linked_expert },
      { role: false, mfa: false, linked: null }
    );
    assert.match(found.body.role_note, /owner grants the expert role in the existing Roles screen/);
    assert.equal(JSON.stringify(found.body).includes("@"), false, "the email is not echoed back");
    const roles = await h.store.listRoleGrants(t.memberA.id);
    assert.equal(roles.some((r) => r.role === "expert"), false, "no role was granted");
  });

  test("create, edit, link; one member per expert; slug locked once active; bio HTML refused", async () => {
    const h = await httpHarness();
    const t = await team(h);
    const e = await createExpert(h, t, "zz-member-a.team@curesoullife.test");
    assert.equal(e.status, "draft");
    assert.equal(e.is_test, false);
    const twice = await post(h, t.ops.token, { action: "create_expert", member_email: "zz-member-a.team@curesoullife.test", fields: Object.assign({}, PROFILE, { slug: "other-slug" }) });
    assert.equal(twice.status, 409);
    assert.equal(twice.body.error, "member_already_linked");
    const html = await post(h, t.ops.token, { action: "update_expert", id: e.id, fields: { bio_markdown: "Hi <script>x</script>" } });
    assert.equal(html.body.error, "bio_html");
    const bad = await post(h, t.ops.token, { action: "update_expert", id: e.id, fields: { languages: ["fr"] } });
    assert.equal(bad.status, 400);
    const zone = await post(h, t.ops.token, { action: "update_expert", id: e.id, fields: { timezone: "Mars/Olympus" } });
    assert.equal(zone.body.error, "invalid_timezone");
    const linked = await post(h, t.ops.token, { action: "link_member", id: e.id, member_email: "zz-member-b.team@curesoullife.test" });
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    const stale = await post(h, t.ops.token, { action: "update_expert", id: e.id, fields: { professional_title: "x" }, expected_updated_at: e.updated_at });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, "stale");

    await verifiedCredential(h, t, e.id, "qualification");
    let current = (await detail(h, t.ops.token, e.id)).expert;
    for (const status of ["pending_verification", "active"]) {
      const moved = await post(h, t.ops.token, { action: "set_expert_status", id: e.id, status, expected_updated_at: current.updated_at });
      assert.equal(moved.status, 200, JSON.stringify(moved.body));
      current = moved.body.expert;
    }
    const slug = await post(h, t.ops.token, { action: "update_expert", id: e.id, fields: { slug: "new-slug" } });
    assert.equal(slug.body.error, "slug_locked");
    const relink = await post(h, t.ops.token, { action: "link_member", id: e.id, member_email: "zz-member-a.team@curesoullife.test" });
    assert.equal(relink.body.error, "link_locked");
  });

  test("test names are refused outside the test project, and allowed (is_test) only on it", async () => {
    const h = await httpHarness();
    const t = await team(h);
    const refused = await post(h, t.ops.token, {
      action: "create_expert",
      member_email: "zz-member-a.team@curesoullife.test",
      fields: Object.assign({}, PROFILE, { display_name: "zz Yoga Expert (TEST)", slug: "zz-yoga-expert" })
    });
    assert.equal(refused.body.error, "test_name_rule");

    const store = createMemoryAuthStore();
    const user = await store.createUserWithProfileAndContact({ email: "zz-test-env@curesoullife.test", display_name: "x", locale: "en" });
    const actor = { user: { id: "00000000-0000-4000-8000-000000000001" } };
    const testSvc = service.createAdminExpertsService({ store, env: { appEnv: "test", isProduction: false } });
    const made = await testSvc.createExpert(actor, {
      member_email: "zz-test-env@curesoullife.test",
      fields: Object.assign({}, PROFILE, { display_name: "zz Yoga Expert (TEST)", slug: "zz-yoga-expert" })
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal(made.body.expert.is_test, true);
    const half = await testSvc.createExpert(actor, {
      member_email: "zz-test-env@curesoullife.test",
      fields: Object.assign({}, PROFILE, { display_name: "zz Yoga Expert (TEST)", slug: "yoga-expert" })
    });
    assert.equal(half.body.error, "test_name_rule");
    assert.ok(user.user.id);
  });

  test("activation needs a verified credential and a verifier who is not the expert", async () => {
    const h = await httpHarness();
    const t = await team(h);
    // An expert_ops admin linked as an expert themselves (before any expert role is granted).
    const self = await createExpert(h, t, "zz-ops.team@curesoullife.test", { slug: "self-linked", display_name: "Self Linked" });
    await post(h, t.ops.token, { action: "set_expert_status", id: self.id, status: "pending_verification" });

    const early = await post(h, t.ops2.token, { action: "set_expert_status", id: self.id, status: "active" });
    assert.equal(early.status, 409);
    assert.equal(early.body.error, "needs_verified_credential");

    const cred = await post(h, t.ops.token, { action: "add_credential", expert_id: self.id, fields: { credential_kind: "qualification", title: "Own qualification" } });
    const ownVerify = await post(h, t.ops.token, { action: "verify_credential", id: cred.body.credential.id });
    assert.equal(ownVerify.status, 403);
    assert.equal(ownVerify.body.error, "verifier_is_expert");
    const ownReject = await post(h, t.ops.token, { action: "reject_credential", id: cred.body.credential.id });
    assert.equal(ownReject.body.error, "verifier_is_expert");

    const other = await post(h, t.ops2.token, { action: "verify_credential", id: cred.body.credential.id });
    assert.equal(other.status, 200);
    const ownActivate = await post(h, t.ops.token, { action: "set_expert_status", id: self.id, status: "active" });
    assert.equal(ownActivate.status, 403);
    assert.equal(ownActivate.body.error, "verifier_is_expert");
    const activated = await post(h, t.ops2.token, { action: "set_expert_status", id: self.id, status: "active" });
    assert.equal(activated.status, 200, JSON.stringify(activated.body));
    assert.equal(activated.body.expert.verified_by_set, true);
    const row = await h.store.expertsAdmin().getExpertById(self.id);
    assert.equal(row.verified_by, t.ops2.id);
    assert.notEqual(row.verified_by, row.user_id);

    const bad = await post(h, t.ops2.token, { action: "set_expert_status", id: self.id, status: "draft" });
    assert.equal(bad.body.error, "status_move_refused");
  });

  test("an expired credential does not count towards activation", async () => {
    const h = await httpHarness();
    const t = await team(h);
    const e = await createExpert(h, t, "zz-member-a.team@curesoullife.test");
    const added = await post(h, t.ops.token, { action: "add_credential", expert_id: e.id, fields: { credential_kind: "certification", title: "Old cert", valid_until: "2020-01-01" } });
    const v = await post(h, t.ops2.token, { action: "verify_credential", id: added.body.credential.id });
    assert.equal(v.body.error, "credential_expired");
  });
});

describe("credentials", () => {
  test("registration needs number and authority; profile only once verified; editing a verified one resets it", async () => {
    const h = await httpHarness();
    const t = await team(h);
    const e = await createExpert(h, t, "zz-member-a.team@curesoullife.test");
    const noNumber = await post(h, t.ops.token, { action: "add_credential", expert_id: e.id, fields: { credential_kind: "registration", title: "Reg", issuing_authority: "Board" } });
    assert.equal(noNumber.body.error, "registration_fields");
    const early = await post(h, t.ops.token, { action: "add_credential", expert_id: e.id, fields: { credential_kind: "qualification", title: "Q", show_on_profile: true } });
    assert.equal(early.body.error, "not_verified");

    const added = await post(h, t.ops.token, { action: "add_credential", expert_id: e.id, fields: { credential_kind: "registration", title: "Reg", issuing_authority: "Board", registration_number: "R-1" } });
    const id = added.body.credential.id;
    const pendingProfile = await post(h, t.ops.token, { action: "update_credential", id, fields: { show_on_profile: true } });
    assert.equal(pendingProfile.body.error, "not_verified");
    const verified = await post(h, t.ops2.token, { action: "verify_credential", id });
    assert.equal(verified.body.is_registered_practitioner, true, "a verified registration sets the practitioner flag");
    const onProfile = await post(h, t.ops.token, { action: "update_credential", id, fields: { show_on_profile: true } });
    assert.equal(onProfile.body.credential.show_on_profile, true);

    const edited = await post(h, t.ops.token, { action: "update_credential", id, fields: { registration_number: "R-2" } });
    assert.equal(edited.body.reset_to_pending, true);
    assert.equal(edited.body.credential.verification_status, "pending");
    assert.equal(edited.body.credential.show_on_profile, false);
    const after = (await detail(h, t.ops.token, e.id)).expert;
    assert.equal(after.is_registered_practitioner, false, "the practitioner flag drops with the last verified registration");

    const rejected = await post(h, t.ops2.token, { action: "reject_credential", id });
    assert.equal(rejected.body.credential.verification_status, "rejected");
    const again = await post(h, t.ops2.token, { action: "verify_credential", id });
    assert.equal(again.body.error, "not_pending");
  });
});

describe("services: fees, legal entity and the medical rule", () => {
  async function setup() {
    const h = await httpHarness();
    const t = await team(h);
    const e = await createExpert(h, t, "zz-member-a.team@curesoullife.test");
    const entity = await h.store.createLegalEntity({ code: "zz-entity", legal_name: "zz Entity (TEST)" });
    return { h, t, e, entity };
  }

  test("paid active needs an approved fee and a legal entity picked from the list", async () => {
    const { h, t, e, entity } = await setup();
    const typed = await post(h, t.ops.token, { action: "add_service", expert_id: e.id, fields: { title: "Paid", category: "yoga", duration_minutes: 30, is_free: false, fee_rupees: "499", legal_entity_id: "CureSoulLife Pvt Ltd" } });
    assert.equal(typed.body.error, "invalid_legal_entity", "a typed entity name is refused");
    const made = await post(h, t.ops.token, { action: "add_service", expert_id: e.id, fields: { title: "Paid", category: "yoga", duration_minutes: 30, buffer_minutes: 10, is_free: false, fee_rupees: "499.50" } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const s = made.body.service;
    assert.equal(s.fee_paise, 49950, "rupees stored as paise");
    assert.equal(s.fee_rupees, "499.50");
    assert.equal(s.fee_label, "Proposed, not approved");
    assert.equal(s.is_active, false);

    let r = await post(h, t.ops.token, { action: "set_service_active", id: s.id, active: true });
    assert.equal(r.body.error, "fee_not_approved");
    const opsApprove = await post(h, t.ops.token, { action: "approve_fee", id: s.id });
    assert.equal(opsApprove.status, 403, "only the owner approves a fee");
    r = await post(h, t.owner.token, { action: "approve_fee", id: s.id });
    assert.equal(r.body.service.fee_label, "Approved");
    r = await post(h, t.ops.token, { action: "set_service_active", id: s.id, active: true });
    assert.equal(r.body.error, "legal_entity_required");
    r = await post(h, t.ops.token, { action: "update_service", id: s.id, fields: { legal_entity_id: entity.id } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await post(h, t.ops.token, { action: "set_service_active", id: s.id, active: true });
    assert.equal(r.body.service.is_active, true);

    r = await post(h, t.ops.token, { action: "update_service", id: s.id, fields: { fee_rupees: "599" } });
    assert.equal(r.body.fee_approval_withdrawn, true);
    assert.equal(r.body.deactivated, true);
    assert.equal(r.body.service.fee_label, "Proposed, not approved");
    assert.equal(r.body.service.is_active, false);
  });

  test("free services carry no fee; bad fees and out-of-range durations are refused; category must be on the expert", async () => {
    const { h, t, e } = await setup();
    const free = await post(h, t.ops.token, { action: "add_service", expert_id: e.id, fields: { title: "Free", category: "yoga", duration_minutes: 15, buffer_minutes: 5, is_free: true } });
    assert.equal(free.body.service.fee_label, "Free");
    assert.equal(free.body.service.fee_rupees, null);
    const on = await post(h, t.ops.token, { action: "set_service_active", id: free.body.service.id, active: true });
    assert.equal(on.body.service.is_active, true, "a free service needs no fee or entity");
    const withFee = await post(h, t.ops.token, { action: "add_service", expert_id: e.id, fields: { title: "Free", category: "yoga", duration_minutes: 15, is_free: true, fee_rupees: "100" } });
    assert.equal(withFee.body.error, "fee_kind");
    for (const fee of ["0", "-5", "abc", "12.345", "2000000"]) {
      const r = await post(h, t.ops.token, { action: "add_service", expert_id: e.id, fields: { title: "P", category: "yoga", duration_minutes: 30, is_free: false, fee_rupees: fee } });
      assert.equal(r.body.error, "invalid_fee", fee);
    }
    const long = await post(h, t.ops.token, { action: "add_service", expert_id: e.id, fields: { title: "P", category: "yoga", duration_minutes: 500, is_free: true } });
    assert.equal(long.body.error, "out_of_range");
    const cat = await post(h, t.ops.token, { action: "add_service", expert_id: e.id, fields: { title: "P", category: "mentorship", duration_minutes: 30, is_free: true } });
    assert.equal(cat.body.error, "category_not_on_expert");
  });

  test("a medical service is refused for a non-practitioner (with the reason) and allowed for a verified practitioner", async () => {
    const { h, t, e } = await setup();
    const d = await detail(h, t.ops.token, e.id);
    assert.match(d.medical_blocked_reason, /verified registered practitioner/);
    assert.equal(d.medical_notice, "Medical consultation: OFF. Needs legal sign-off and a verified practitioner.");
    const refused = await post(h, t.ops.token, { action: "add_service", expert_id: e.id, fields: { title: "Medical", category: "ayurveda", service_kind: "medical", duration_minutes: 30, is_free: true } });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error, "medical_needs_practitioner");
    const wellness = await post(h, t.ops.token, { action: "add_service", expert_id: e.id, fields: { title: "W", category: "ayurveda", duration_minutes: 30, is_free: true } });
    const toMedical = await post(h, t.ops.token, { action: "update_service", id: wellness.body.service.id, fields: { service_kind: "medical" } });
    assert.equal(toMedical.body.error, "medical_needs_practitioner");

    await verifiedCredential(h, t, e.id, "registration");
    const d2 = await detail(h, t.ops.token, e.id);
    assert.equal(d2.medical_blocked_reason, null);
    const yogaMedical = await post(h, t.ops.token, { action: "add_service", expert_id: e.id, fields: { title: "M", category: "yoga", service_kind: "medical", duration_minutes: 30, is_free: true } });
    assert.equal(yogaMedical.body.error, "medical_category");
    const allowed = await post(h, t.ops.token, { action: "add_service", expert_id: e.id, fields: { title: "Medical", category: "ayurveda", service_kind: "medical", duration_minutes: 30, is_free: true } });
    assert.equal(allowed.status, 201, JSON.stringify(allowed.body));
  });
});

describe("availability rules", () => {
  test("add, edit and remove; times, weekday and zone validated; empty zone uses the expert's", async () => {
    const h = await httpHarness();
    const t = await team(h);
    const e = await createExpert(h, t, "zz-member-a.team@curesoullife.test");
    const added = await post(h, t.ops.token, { action: "add_rule", expert_id: e.id, fields: { weekday: 1, start_local: "10:30", end_local: "11:50", slot_kind: "free" } });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    assert.deepEqual(
      [added.body.rule.start_local, added.body.rule.end_local, added.body.rule.timezone, added.body.rule.slot_kind],
      ["10:30", "11:50", "Asia/Kolkata", "free"]
    );
    for (const fields of [
      { weekday: 8, start_local: "10:00", end_local: "11:00" },
      { weekday: 1, start_local: "11:00", end_local: "10:00" },
      { weekday: 1, start_local: "25:00", end_local: "26:00" },
      { weekday: 1, start_local: "10:00", end_local: "11:00", timezone: "IST" },
      { weekday: 1, start_local: "10:00", end_local: "11:00", slot_kind: "vip" }
    ]) {
      const r = await post(h, t.ops.token, { action: "add_rule", expert_id: e.id, fields });
      assert.equal(r.status, 400, JSON.stringify(fields));
    }
    const edited = await post(h, t.ops.token, { action: "update_rule", id: added.body.rule.id, fields: { end_local: "12:10" } });
    assert.equal(edited.body.rule.end_local, "12:10");
    const removed = await post(h, t.ops.token, { action: "remove_rule", id: added.body.rule.id });
    assert.equal(removed.body.removed, true);
    assert.equal((await detail(h, t.ops.token, e.id)).rules.length, 0);
  });
});

describe("calendar blocks", () => {
  test("a block over confirmed appointments returns the count as a warning and cancels nothing", async () => {
    const h = await httpHarness();
    const t = await team(h);
    const e = await createExpert(h, t, "zz-member-a.team@curesoullife.test");
    const map = h.store._appointments || (h.store._appointments = new Map());
    const appt = (id, status, start, end) =>
      map.set(id, { id, expert_user_id: t.memberA.id, member_user_id: t.memberB.id, status, scheduled_start: start, scheduled_end: end });
    appt("a1", "confirmed", "2027-01-04T05:00:00.000Z", "2027-01-04T05:30:00.000Z");
    appt("a2", "confirmed", "2027-01-04T08:30:00.000Z", "2027-01-04T09:00:00.000Z");
    appt("a3", "cancelled", "2027-01-04T06:00:00.000Z", "2027-01-04T06:30:00.000Z");
    appt("a4", "confirmed", "2027-01-05T05:00:00.000Z", "2027-01-05T05:30:00.000Z");
    const before = JSON.stringify(Array.from(map.values()));

    // 10:00–15:00 Asia/Kolkata = 04:30–09:30 UTC.
    const r = await post(h, t.sched.token, { action: "add_block", expert_id: e.id, block_kind: "leave", starts_at: "2027-01-04T10:00", ends_at: "2027-01-04T15:00" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.overlapping_confirmed, 2);
    assert.equal(r.body.cancelled_appointments, 0);
    assert.match(r.body.warning, /overlaps 2 confirmed appointments\. Nothing was cancelled\./);
    assert.equal(r.body.block.starts_at, "2027-01-04T04:30:00.000Z");
    assert.equal(r.body.block.status, "requested");
    assert.equal(JSON.stringify(Array.from(map.values())), before, "no appointment changed");
    const auditRow = Array.from(h.store._auditLogs.values()).find((a) => a.action === "expert_block.create");
    assert.equal(auditRow.details.overlapping_confirmed, 2);

    const clear = await post(h, t.sched.token, { action: "add_block", expert_id: e.id, block_kind: "holiday", starts_at: "2027-02-01T00:00:00Z", ends_at: "2027-02-02T00:00:00Z" });
    assert.equal(clear.body.overlapping_confirmed, 0);
    assert.equal("warning" in clear.body, false);

    const approved = await post(h, t.sched.token, { action: "approve_block", id: r.body.block.id });
    assert.equal(approved.body.block.status, "approved");
    const cancelled = await post(h, t.sched.token, { action: "cancel_block", id: r.body.block.id });
    assert.equal(cancelled.body.block.status, "cancelled");
    assert.equal((await post(h, t.sched.token, { action: "approve_block", id: r.body.block.id })).body.error, "not_requested");

    for (const bad of [
      { block_kind: "party", starts_at: "2027-01-04T10:00", ends_at: "2027-01-04T11:00" },
      { block_kind: "leave", starts_at: "2027-01-04T11:00", ends_at: "2027-01-04T10:00" },
      { block_kind: "leave", starts_at: "tomorrow", ends_at: "2027-01-04T10:00" },
      { block_kind: "leave", starts_at: "2027-01-01T00:00", ends_at: "2028-06-01T00:00" }
    ]) {
      const b = await post(h, t.sched.token, Object.assign({ action: "add_block", expert_id: e.id }, bad));
      assert.equal(b.status, 400, JSON.stringify(bad));
    }
  });
});

describe("settings", () => {
  test("owner reads and edits within the ranges; medical and retention are read-only", async () => {
    const h = await httpHarness();
    const t = await team(h);
    const r = await get(h, t.owner.token, { view: "settings" });
    assert.equal(r.status, 200);
    assert.equal(r.body.medical.notice, "Medical consultation: OFF. Needs legal sign-off and a verified practitioner.");
    assert.equal(r.body.medical.editable, false);
    assert.equal(r.body.retention.notice, "No automatic deletion.");
    assert.equal(r.body.retention.editable, false);
    assert.equal(r.body.retention.rows.length, 14);
    assert.ok(r.body.retention.rows.every((x) => x.auto_delete_enabled === false));
    assert.equal("medical_enabled" in r.body.settings, false);

    const saved = await post(h, t.owner.token, { action: "update_settings", fields: { hold_minutes: 15, booking_window_days: 14 }, expected_updated_at: r.body.updated_at });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.settings.hold_minutes, 15);
    const stale = await post(h, t.owner.token, { action: "update_settings", fields: { hold_minutes: 20 }, expected_updated_at: r.body.updated_at });
    assert.equal(stale.body.error, "stale");
    for (const fields of [{ hold_minutes: 1 }, { booking_window_days: 91 }, { free_daily_limit_per_expert: 49 }, { hold_minutes: "ten" }, { reminder_short_minutes: 120, reminder_long_minutes: 100 }]) {
      const bad = await post(h, t.owner.token, { action: "update_settings", fields });
      assert.equal(bad.status, 400, JSON.stringify(fields));
    }
    for (const key of ["medical_enabled", "medical_legal_signoff_at"]) {
      const locked = await post(h, t.owner.token, { action: "update_settings", fields: { [key]: true } });
      assert.equal(locked.status, 403, key);
      assert.equal(locked.body.error, "medical_locked");
    }
    const unknown = await post(h, t.owner.token, { action: "update_settings", fields: { auto_delete_enabled: true } });
    assert.equal(unknown.body.error, "field_not_allowed");
    const after = await get(h, t.owner.token, { view: "settings" });
    assert.equal(after.body.medical.enabled, false);
  });
});

describe("audit", () => {
  test("every change writes an audit row with ids, field names and counts only, never content", async () => {
    const h = await httpHarness();
    const t = await team(h);
    const e = await createExpert(h, t, "zz-member-a.team@curesoullife.test", { bio_markdown: "SECRET-BIO-TEXT" });
    await post(h, t.ops.token, { action: "update_expert", id: e.id, fields: { professional_title: "SECRET-TITLE" } });
    const cred = await post(h, t.ops.token, { action: "add_credential", expert_id: e.id, fields: { credential_kind: "registration", title: "SECRET-CRED", issuing_authority: "SECRET-AUTH", registration_number: "SECRET-NUM" } });
    await post(h, t.ops2.token, { action: "verify_credential", id: cred.body.credential.id });
    await post(h, t.ops.token, { action: "add_service", expert_id: e.id, fields: { title: "SECRET-SVC", category: "yoga", duration_minutes: 30, is_free: false, fee_rupees: "777" } });
    await post(h, t.ops.token, { action: "add_rule", expert_id: e.id, fields: { weekday: 2, start_local: "09:00", end_local: "10:00" } });
    await post(h, t.sched.token, { action: "add_block", expert_id: e.id, block_kind: "leave", starts_at: "2027-03-01T10:00", ends_at: "2027-03-01T11:00" });
    const s = await get(h, t.owner.token, { view: "settings" });
    await post(h, t.owner.token, { action: "update_settings", fields: { hold_minutes: 12 }, expected_updated_at: s.body.updated_at });

    const rows = Array.from(h.store._auditLogs.values()).filter((a) => /^(expert|appointment_settings)/.test(a.action));
    const actions = rows.map((a) => a.action);
    for (const a of ["expert.create", "expert.update", "expert_credential.create", "expert_credential.verify", "expert_service.create", "expert_rule.create", "expert_block.create", "appointment_settings.update"]) {
      assert.ok(actions.includes(a), a);
    }
    const all = JSON.stringify(rows);
    for (const secret of ["SECRET-BIO-TEXT", "SECRET-TITLE", "SECRET-CRED", "SECRET-AUTH", "SECRET-NUM", "SECRET-SVC", "77700", "zz-member-a", "@"]) {
      assert.equal(all.includes(secret), false, secret + " leaked into the audit log");
    }
    rows.forEach((a) => assert.ok(a.actor_user_id, a.action));
  });
});

describe("helpers", () => {
  test("rupees to paise and back without floating point; ranges parsed from PostgREST text", () => {
    assert.equal(service.rupeesToPaise("499").value, 49900);
    assert.equal(service.rupeesToPaise("0.10").value, 10);
    assert.equal(service.rupeesToPaise("1,499.5").value, 149950);
    assert.equal(service.paiseToRupees(49900), "499");
    assert.equal(service.paiseToRupees(149905), "1499.05");
    const q = '"';
    assert.deepEqual(service.parseRange("[" + q + "2027-01-04 04:30:00+00" + q + "," + q + "2027-01-04 09:30:00+00" + q + ")"), {
      starts_at: "2027-01-04T04:30:00.000Z",
      ends_at: "2027-01-04T09:30:00.000Z"
    });
    assert.equal(service.instant("2027-07-01T09:00", "Europe/London", "x").value, "2027-07-01T08:00:00.000Z", "summer time handled");
  });
});
