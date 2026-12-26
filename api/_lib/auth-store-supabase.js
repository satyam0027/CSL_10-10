"use strict";

const { createAppointmentsStore } = require("./appointments-store-supabase");
const { createAdminExpertsStore } = require("./admin-experts-store-supabase");
const { createMemberBookingStore } = require("./member-booking-store-supabase");

function quotePostgrestFilterValue(value) {
  return '"' + String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

// Part 7 learning modules (learning_items with item_kind = 'module').
const MODULE_COLUMNS = [
  "id",
  "slug",
  "title",
  "summary",
  "item_kind",
  "is_published",
  "sort_order",
  "created_at",
  "updated_at",
  "module_code",
  "sequence_number",
  "language",
  "knowledge_domain_id",
  "publication_status",
  "access_level",
  "estimated_minutes",
  "main_media_kind",
  "youtube_video_id",
  "media_id",
  "written_content",
  "key_insights",
  "reflection_questions",
  "daily_action",
  "references_list",
  "knowledge_types",
  "author_name",
  "reviewer_name",
  "expert_review_required",
  "expert_type",
  "expert_reviewer_name",
  "last_reviewed_at",
  "rights_confirmed",
  "approved_by",
  "approved_at",
  "content_version",
  "published_at",
  "translation_group_id"
].join(",");

const MODULE_LIST_COLUMNS =
  "id,slug,title,module_code,sequence_number,language,knowledge_domain_id,publication_status,access_level,content_version,published_at,updated_at";

// Member module page. Never approver, rights, revisions, content_version, media_id or staff ids.
const MEMBER_MODULE_COLUMNS = [
  "id",
  "slug",
  "module_code",
  "title",
  "summary",
  "language",
  "estimated_minutes",
  "knowledge_domain_id",
  "main_media_kind",
  "youtube_video_id",
  "written_content",
  "key_insights",
  "reflection_questions",
  "daily_action",
  "references_list",
  "knowledge_types",
  "author_name",
  "reviewer_name",
  "expert_type",
  "expert_reviewer_name",
  "last_reviewed_at",
  "item_kind",
  "publication_status",
  "is_published",
  "access_level",
  "sequence_number"
].join(",");

const MEMBER_MODULE_INDEX_COLUMNS =
  "id,slug,title,language,estimated_minutes,knowledge_domain_id,sequence_number,item_kind,publication_status,is_published,access_level";

const CHECKIN_MAP_COLUMNS = "id,map_key,source_kind,source_value,target_kind,target_ref,weight,is_active";
const RECOMMENDATION_MAP_CONFLICT = "map_key,source_kind,source_value,target_kind,target_ref";

const MEMBER_MODULE_CARD_COLUMNS =
  "id,slug,module_code,title,summary,language,estimated_minutes,knowledge_domain_id,main_media_kind,knowledge_types,item_kind,publication_status,is_published,access_level,sort_order,sequence_number";

// is_published is never written directly: the database derives it from publication_status.
const MODULE_UPDATABLE = [
  "title",
  "summary",
  "language",
  "knowledge_domain_id",
  "estimated_minutes",
  "main_media_kind",
  "youtube_video_id",
  "written_content",
  "key_insights",
  "reflection_questions",
  "daily_action",
  "references_list",
  "knowledge_types",
  "author_name",
  "reviewer_name",
  "expert_review_required",
  "expert_type",
  "expert_reviewer_name",
  "last_reviewed_at",
  "rights_confirmed",
  "publication_status",
  "approved_by",
  "approved_at",
  "content_version"
];

// RETURNS TABLE columns of learning_analytics_monthly / _totals (Part 7 Step 10).
const LEARNING_MONTHLY_COLUMNS = [
  "learning_item_id",
  "module_code",
  "module_slug",
  "module_title",
  "language",
  "knowledge_domain_slug",
  "knowledge_types",
  "estimated_minutes",
  "start_count",
  "complete_count",
  "saved_count",
  "resume_count",
  "practice_open_count",
  "learner_count",
  "estimated_learning_minutes"
];
const LEARNING_TOTALS_COLUMNS = [
  "published_modules",
  "active_learners",
  "returning_learners",
  "repeat_learners",
  "start_count",
  "complete_count",
  "saved_count",
  "resume_count",
  "practice_open_count",
  "estimated_learning_minutes",
  "completed_without_minutes"
];

const MODULE_LINK_TABLES = {
  dimensions: { table: "learning_item_dimensions", column: "dimension_id" },
  practices: { table: "learning_item_practices", column: "practice_id" },
  related: { table: "learning_item_related", column: "related_item_id" }
};

const REVISION_LIST_COLUMNS = "id,learning_item_id,version,change_summary,edited_by,approved_by,created_at";

const PATHWAY_COLUMNS = "id,slug,title,description,publication_status,sort_order,language,updated_at";
const PATHWAY_UPDATABLE = ["slug", "title", "description", "language", "publication_status"];
const PATHWAY_ITEM_COLUMNS = "pathway_id,learning_item_id,position";
const PATHWAY_MODULE_COLUMNS = "id,slug,title,module_code,item_kind,publication_status,is_published,access_level";
const IN_CHUNK = 100;

const IP_ASSET_COLUMNS =
  "id,asset_code,title,asset_type,status,legal_entity,reference_number,notes,archived_at,created_at,updated_at";
const IP_ASSET_UPDATABLE = ["title", "asset_type", "status", "legal_entity", "reference_number", "notes", "archived_at"];
const IP_LINK_TABLES = {
  modules: { table: "ip_asset_links", column: "learning_item_id" },
  practices: { table: "ip_asset_practice_links", column: "practice_id" }
};

function chunked(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function createSupabaseAuthStore(client) {
  return {
    async findVerifiedContactByEmail(email) {
      const { data, error } = await client
        .from("verified_contacts")
        .select("id,user_id,channel,value_normalized,is_primary,verified_at")
        .eq("channel", "email")
        .eq("value_normalized", email)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async findUserById(userId) {
      const { data, error } = await client
        .from("users")
        .select(
          "id,display_id,status,created_at,updated_at,closed_at,last_login_at,registration_source"
        )
        .eq("id", userId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async findUserByDisplayId(displayId) {
      const { data, error } = await client
        .from("users")
        .select(
          "id,display_id,status,created_at,updated_at,closed_at,last_login_at,registration_source"
        )
        .eq("display_id", displayId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async findProfileByUserId(userId) {
      const { data, error } = await client
        .from("member_profiles")
        .select(
          "user_id,display_name,locale,country_code,timezone,city,age_group,gender,created_at,updated_at"
        )
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async cancelOpenChallenges(destinationHash, purpose) {
      const { error } = await client
        .from("otp_challenges")
        .update({ cancelled_at: new Date().toISOString() })
        .eq("destination_hash", destinationHash)
        .eq("purpose", purpose)
        .is("consumed_at", null)
        .is("cancelled_at", null);
      if (error) throw error;
    },

    async findLatestOpenChallenge(destinationHash, purpose) {
      const { data, error } = await client
        .from("otp_challenges")
        .select("*")
        .eq("destination_hash", destinationHash)
        .eq("purpose", purpose)
        .is("consumed_at", null)
        .is("cancelled_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async createChallenge(row) {
      const { data, error } = await client
        .from("otp_challenges")
        .insert({
          user_id: row.user_id || null,
          channel: row.channel,
          destination_hash: row.destination_hash,
          purpose: row.purpose,
          code_hash: row.code_hash,
          expires_at: row.expires_at,
          max_attempts: row.max_attempts || 5
        })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async getChallenge(challengeId) {
      const { data, error } = await client
        .from("otp_challenges")
        .select("*")
        .eq("id", challengeId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async updateChallenge(challengeId, patch) {
      const { data, error } = await client
        .from("otp_challenges")
        .update(patch)
        .eq("id", challengeId)
        .select("*")
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async createUserWithProfileAndContact(input) {
      const insertRow = {
        status: "active",
        registration_source: input.registration_source || "web_register"
      };
      // Align with Supabase Auth user id when provided (auth.uid() === users.id).
      if (input.id) insertRow.id = input.id;

      const { data: user, error: userError } = await client
        .from("users")
        .insert(insertRow)
        .select(
          "id,display_id,status,created_at,updated_at,closed_at,last_login_at,registration_source"
        )
        .single();
      if (userError) throw userError;

      const { data: profile, error: profileError } = await client
        .from("member_profiles")
        .insert({
          user_id: user.id,
          display_name: input.display_name || null,
          locale: input.locale || null
        })
        .select("*")
        .single();
      if (profileError) {
        await client.from("users").delete().eq("id", user.id);
        throw profileError;
      }

      const { data: contact, error: contactError } = await client
        .from("verified_contacts")
        .insert({
          user_id: user.id,
          channel: "email",
          value_normalized: input.email,
          value_display: input.email,
          is_primary: true
        })
        .select("*")
        .single();
      if (contactError) {
        await client.from("member_profiles").delete().eq("user_id", user.id);
        await client.from("users").delete().eq("id", user.id);
        if (contactError.code === "23505") {
          const err = new Error("duplicate_contact");
          err.code = "duplicate_contact";
          throw err;
        }
        throw contactError;
      }

      return { user, profile, contact };
    },

    async createConsentRecords(userId, items) {
      if (!items || !items.length) return [];
      const rows = items.map(function (item) {
        return {
          user_id: userId,
          purpose: item.purpose,
          policy_version: item.policy_version || "v1",
          source: item.source || "register"
        };
      });
      const { data, error } = await client.from("consent_records").insert(rows).select("*");
      if (error) throw error;
      for (const item of items) {
        await this.appendConsentEvent({
          user_id: userId,
          consent_type: item.purpose,
          action: "accepted",
          notice_version: item.policy_version || "v1",
          source: item.source || "register"
        });
      }
      return data || [];
    },

    async appendConsentEvent(row) {
      const { data, error } = await client
        .from("consent_events")
        .insert({
          user_id: row.user_id,
          consent_type: row.consent_type,
          action: row.action,
          notice_version: row.notice_version || "v1",
          source: row.source || "account_settings",
          occurred_at: row.occurred_at || new Date().toISOString()
        })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async listConsentEvents(userId) {
      const { data, error } = await client
        .from("consent_events")
        .select("id,user_id,consent_type,action,occurred_at,notice_version,source")
        .eq("user_id", userId)
        .order("occurred_at", { ascending: false });
      if (error) throw error;
      return data || [];
    },

    async getNotificationPreferences(userId) {
      const { data, error } = await client
        .from("notification_preferences")
        .select("*")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async upsertNotificationPreferences(userId, prefs) {
      const payload = Object.assign(
        {
          user_id: userId,
          wellness_emails: false,
          whatsapp_updates: false,
          daily_practice_reminders: false,
          course_program_offers: false,
          optional_analytics: false
        },
        prefs || {},
        { user_id: userId, updated_at: new Date().toISOString() }
      );
      const { data, error } = await client
        .from("notification_preferences")
        .upsert(payload, { onConflict: "user_id" })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async listSessionsForUser(userId) {
      const { data, error } = await client
        .from("sessions")
        .select(
          "id,created_at,expires_at,revoked_at,user_agent,device_label,last_used_at,session_kind"
        )
        .eq("user_id", userId)
        .order("last_used_at", { ascending: false, nullsFirst: false });
      if (error) throw error;
      return data || [];
    },

    async createPrivacyRequest(userId, kind) {
      const { data, error } = await client
        .from("privacy_requests")
        .insert({
          user_id: userId,
          request_kind: kind,
          status: "received"
        })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async listPrivacyRequests(userId) {
      const { data, error } = await client
        .from("privacy_requests")
        .select("id,request_kind,status,created_at,closed_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data || [];
    },

    async getOpenDeletionRequest(userId) {
      const { data, error } = await client
        .from("account_deletion_requests")
        .select("*")
        .eq("user_id", userId)
        .not("status", "in", '("completed","cancelled")')
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async createDeletionRequest(userId) {
      const { data, error } = await client
        .from("account_deletion_requests")
        .insert({ user_id: userId, status: "started" })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async updateDeletionRequest(idValue, patch) {
      const allowed = Object.assign({}, patch, { updated_at: new Date().toISOString() });
      const { data, error } = await client
        .from("account_deletion_requests")
        .update(allowed)
        .eq("id", idValue)
        .select("*")
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async getPrimaryEmail(userId) {
      const { data, error } = await client
        .from("verified_contacts")
        .select("value_normalized")
        .eq("user_id", userId)
        .eq("channel", "email")
        .order("is_primary", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return (data && data.value_normalized) || null;
    },

    async updateProfile(userId, patch) {
      const allowed = {};
      [
        "display_name",
        "locale",
        "country_code",
        "timezone",
        "city",
        "age_group",
        "gender"
      ].forEach(function (key) {
        if (Object.prototype.hasOwnProperty.call(patch, key)) allowed[key] = patch[key];
      });
      allowed.updated_at = new Date().toISOString();
      const { data, error } = await client
        .from("member_profiles")
        .update(allowed)
        .eq("user_id", userId)
        .select("*")
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async updateUser(userId, patch) {
      const allowed = {};
      ["last_login_at", "status", "closed_at"].forEach(function (key) {
        if (Object.prototype.hasOwnProperty.call(patch, key)) allowed[key] = patch[key];
      });
      allowed.updated_at = new Date().toISOString();
      const { data, error } = await client
        .from("users")
        .update(allowed)
        .eq("id", userId)
        .select(
          "id,display_id,status,created_at,updated_at,closed_at,last_login_at,registration_source"
        )
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async getPreference(userId, key) {
      const { data, error } = await client
        .from("preferences")
        .select("*")
        .eq("user_id", userId)
        .eq("preference_key", key)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async upsertPreference(userId, key, value) {
      const { data, error } = await client
        .from("preferences")
        .upsert(
          {
            user_id: userId,
            preference_key: key,
            preference_value: value,
            updated_at: new Date().toISOString()
          },
          { onConflict: "user_id,preference_key" }
        )
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async createSession(row) {
      const { data, error } = await client
        .from("sessions")
        .insert({
          user_id: row.user_id,
          token_hash: row.token_hash,
          expires_at: row.expires_at,
          user_agent: row.user_agent || null,
          ip_hash: row.ip_hash || null,
          device_key: row.device_key || null,
          device_label: row.device_label || null,
          last_used_at: row.last_used_at || new Date().toISOString(),
          session_kind: row.session_kind || "member",
          reauth_at: row.reauth_at || null,
          mfa_verified_at: row.mfa_verified_at || null
        })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async findSessionByTokenHash(tokenHash) {
      const { data, error } = await client
        .from("sessions")
        .select("*")
        .eq("token_hash", tokenHash)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async touchSession(sessionId, patch) {
      const allowed = {};
      [
        "last_used_at",
        "expires_at",
        "reauth_at",
        "mfa_verified_at",
        "device_key",
        "device_label"
      ].forEach(function (key) {
        if (Object.prototype.hasOwnProperty.call(patch, key)) allowed[key] = patch[key];
      });
      const { data, error } = await client
        .from("sessions")
        .update(allowed)
        .eq("id", sessionId)
        .select("*")
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async userHasStaffRole(userId) {
      const { data, error } = await client
        .from("roles_permissions")
        .select("role")
        .eq("user_id", userId)
        .is("revoked_at", null)
        .in("role", ["admin", "expert", "staff", "instructor"])
        .limit(1);
      if (error) throw error;
      return !!(data && data.length);
    },

    async listRoleGrants(userId) {
      const { data, error } = await client
        .from("roles_permissions")
        .select("id,user_id,role,permission,admin_sub_role,granted_at,revoked_at")
        .eq("user_id", userId)
        .is("revoked_at", null);
      if (error) throw error;
      return data || [];
    },

    async grantRole(userId, role, adminSubRole) {
      const { data, error } = await client
        .from("roles_permissions")
        .insert({
          user_id: userId,
          role: role,
          permission: "access",
          admin_sub_role: adminSubRole || null
        })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async getMfaSecret(userId) {
      const { data, error } = await client
        .from("mfa_totp_secrets")
        .select("*")
        .eq("user_id", userId)
        .is("disabled_at", null)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async upsertMfaSecret(userId, secretEncrypted) {
      const { data, error } = await client
        .from("mfa_totp_secrets")
        .upsert(
          {
            user_id: userId,
            secret_encrypted: secretEncrypted,
            enrolled_at: new Date().toISOString(),
            disabled_at: null
          },
          { onConflict: "user_id" }
        )
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async touchMfaVerified(userId) {
      const { data, error } = await client
        .from("mfa_totp_secrets")
        .update({ last_verified_at: new Date().toISOString() })
        .eq("user_id", userId)
        .select("*")
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async listEntitlementsForUser(userId) {
      const { data, error } = await client
        .from("product_entitlements")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data || [];
    },

    async countUnreadNotifications(userId) {
      const { count, error } = await client
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .eq("status", "unread");
      if (error) return 0;
      return count || 0;
    },

    async listNotificationsForUser(userId, opts) {
      const limit = (opts && opts.limit) || 30;
      const { data, error } = await client
        .from("notifications")
        .select("id,channel,title,body,status,related_kind,related_id,created_at,read_at,metadata")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data || [];
    },

    async createNotification(row) {
      const { data, error } = await client
        .from("notifications")
        .insert({
          user_id: row.user_id,
          channel: row.channel || "in_app",
          title: row.title,
          body: row.body || "",
          status: row.status || "unread",
          related_kind: row.related_kind || null,
          related_id: row.related_id || null,
          metadata: row.metadata || {}
        })
        .select("*")
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async markNotificationRead(userId, notificationId) {
      const { data, error } = await client
        .from("notifications")
        .update({
          status: "read",
          read_at: new Date().toISOString()
        })
        .eq("user_id", userId)
        .eq("id", notificationId)
        .select("*")
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async markAllNotificationsRead(userId) {
      const { data, error } = await client
        .from("notifications")
        .update({
          status: "read",
          read_at: new Date().toISOString()
        })
        .eq("user_id", userId)
        .eq("status", "unread")
        .select("id");
      if (error) throw error;
      return (data && data.length) || 0;
    },

    async getFeaturedForDate(scheduleDate) {
      const { data, error } = await client
        .from("featured_schedule")
        .select("*")
        .eq("schedule_date", scheduleDate)
        .eq("is_published", true)
        .order("sort_order", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async getPracticeById(practiceId) {
      const { data, error } = await client
        .from("practices")
        .select("*")
        .eq("id", practiceId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async getPracticeBySlug(slug) {
      const { data, error } = await client
        .from("practices")
        .select("*")
        .eq("slug", slug)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async listPracticesByIdsOrSlugs(opts) {
      const uuidRe =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      const slugRe = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i;
      const ids = [];
      const slugs = [];
      ((opts && opts.ids) || []).forEach(function (id) {
        const value = String(id || "");
        if (uuidRe.test(value) && ids.indexOf(value) === -1) ids.push(value);
      });
      ((opts && opts.slugs) || []).forEach(function (slug) {
        const value = String(slug || "");
        if (slugRe.test(value) && value.length <= 80 && slugs.indexOf(value) === -1) {
          slugs.push(value);
        }
      });
      if (!ids.length && !slugs.length) return [];
      const parts = [];
      if (ids.length) {
        parts.push("id.in.(" + ids.map(quotePostgrestFilterValue).join(",") + ")");
      }
      if (slugs.length) {
        parts.push("slug.in.(" + slugs.map(quotePostgrestFilterValue).join(",") + ")");
      }
      const { data, error } = await client
        .from("practices")
        .select("id,slug,title,duration_seconds,access_level,publication_status")
        .or(parts.join(","))
        .limit((opts && opts.limit) || 200);
      if (error) throw error;
      return data || [];
    },

    async getPublishedPracticeLanding(slug) {
      const { data, error } = await client
        .from("practices")
        .select(
          "slug,title,summary,duration_seconds,category,difficulty,language,preparation,precautions,publication_status,metadata"
        )
        .eq("slug", slug)
        .eq("publication_status", "published")
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async getPracticeLandingStatus(slug) {
      const { data, error } = await client
        .from("practices")
        .select("slug,publication_status")
        .eq("slug", slug)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async listPublishedPracticeLandings(limit) {
      const { data, error } = await client
        .from("practices")
        .select(
          "slug,title,summary,duration_seconds,category,difficulty,language,preparation,precautions,publication_status,metadata"
        )
        .eq("publication_status", "published")
        .order("sort_order", { ascending: true })
        .order("title", { ascending: true })
        .limit(limit || 200);
      if (error) throw error;
      return data || [];
    },

    async listPublishedPracticeLandingSlugs(limit) {
      const { data, error } = await client
        .from("practices")
        .select("slug,publication_status")
        .eq("publication_status", "published")
        .order("sort_order", { ascending: true })
        .limit(limit || 200);
      if (error) throw error;
      return data || [];
    },

    async listPublishedPractices(limit) {
      const { data, error } = await client
        .from("practices")
        .select("*")
        .eq("is_published", true)
        .order("sort_order", { ascending: true })
        .limit(limit || 8);
      if (error) throw error;
      return data || [];
    },

    async listPublishedLibraryPractices(limit) {
      const { data, error } = await client
        .from("practices")
        .select(
          "id,slug,title,summary,duration_seconds,category,language,difficulty,access_level,publication_status,sort_order"
        )
        .eq("publication_status", "published")
        .order("sort_order", { ascending: true })
        .order("title", { ascending: true })
        .limit(limit || 200);
      if (error) throw error;
      return data || [];
    },

    async listPracticesAdmin(opts) {
      const limit = (opts && opts.limit) || 200;
      const { data, error } = await client
        .from("practices")
        .select("*")
        .order("sort_order", { ascending: true })
        .order("title", { ascending: true })
        .limit(limit);
      if (error) throw error;
      return data || [];
    },

    async createPractice(row) {
      const { data, error } = await client
        .from("practices")
        .insert({
          slug: row.slug,
          title: row.title,
          summary: row.summary || null,
          duration_seconds: row.duration_seconds != null ? row.duration_seconds : null,
          category: row.category || null,
          language: row.language || "en",
          difficulty: row.difficulty || null,
          access_level: row.access_level || "open",
          publication_status: row.publication_status || "draft",
          is_published: row.is_published === true,
          publish_date: row.publish_date || null,
          preparation: row.preparation || null,
          precautions: row.precautions || null,
          sort_order: row.sort_order != null ? row.sort_order : 0,
          metadata: row.metadata || {},
          updated_at: new Date().toISOString()
        })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async updatePractice(practiceId, patch) {
      const payload = Object.assign({}, patch || {}, {
        updated_at: new Date().toISOString()
      });
      const { data, error } = await client
        .from("practices")
        .update(payload)
        .eq("id", practiceId)
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async getPracticeMedia(practiceId) {
      const { data, error } = await client
        .from("practice_media")
        .select("*")
        .eq("practice_id", practiceId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async upsertPracticeMedia(row) {
      const practiceId = row.practice_id;
      const payload = {
        practice_id: practiceId,
        streaming_file_key:
          row.streaming_file_key !== undefined ? row.streaming_file_key : undefined,
        cover_image_key: row.cover_image_key !== undefined ? row.cover_image_key : undefined,
        transcript_key: row.transcript_key !== undefined ? row.transcript_key : undefined,
        master_file_key: row.master_file_key !== undefined ? row.master_file_key : undefined,
        rights_note: row.rights_note !== undefined ? row.rights_note : undefined,
        rights_confirmed:
          row.rights_confirmed !== undefined ? !!row.rights_confirmed : undefined,
        reviewer: row.reviewer !== undefined ? row.reviewer : undefined,
        reviewed_at: row.reviewed_at !== undefined ? row.reviewed_at : undefined,
        approved_by: row.approved_by !== undefined ? row.approved_by : undefined,
        content_version:
          row.content_version !== undefined ? Number(row.content_version) || 1 : undefined,
        streaming_file_bytes:
          row.streaming_file_bytes !== undefined
            ? row.streaming_file_bytes == null
              ? null
              : Number(row.streaming_file_bytes)
            : undefined,
        updated_at: new Date().toISOString()
      };
      Object.keys(payload).forEach(function (key) {
        if (payload[key] === undefined) delete payload[key];
      });
      const { data, error } = await client
        .from("practice_media")
        .upsert(payload, { onConflict: "practice_id" })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async getLearningItemById(itemId) {
      const { data, error } = await client
        .from("learning_items")
        .select("*")
        .eq("id", itemId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async getLearningItemBySlug(slug) {
      const { data, error } = await client
        .from("learning_items")
        .select("*")
        .eq("slug", slug)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async listModulesAdmin(opts) {
      const limit = (opts && opts.limit) || 500;
      let query = client.from("learning_items").select(MODULE_LIST_COLUMNS).eq("item_kind", "module");
      if (opts && opts.status) query = query.eq("publication_status", opts.status);
      if (opts && opts.knowledge_domain_id) {
        query = query.eq("knowledge_domain_id", opts.knowledge_domain_id);
      }
      const { data, error } = await query.order("sequence_number", { ascending: true }).limit(limit);
      if (error) throw error;
      return data || [];
    },

    async getModuleById(moduleId) {
      const { data, error } = await client
        .from("learning_items")
        .select(MODULE_COLUMNS)
        .eq("id", moduleId)
        .eq("item_kind", "module")
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async findLearningItemBySlug(slug) {
      const { data, error } = await client
        .from("learning_items")
        .select("id,slug,item_kind")
        .eq("slug", slug)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async findLearningItemBySequence(sequenceNumber) {
      const { data, error } = await client
        .from("learning_items")
        .select("id,sequence_number,module_code")
        .eq("sequence_number", sequenceNumber)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async findLearningItemByModuleCode(moduleCode) {
      const { data, error } = await client
        .from("learning_items")
        .select("id,sequence_number,module_code")
        .eq("module_code", moduleCode)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async getMaxSequenceNumber() {
      const { data, error } = await client
        .from("learning_items")
        .select("sequence_number")
        .not("sequence_number", "is", null)
        .order("sequence_number", { ascending: false })
        .limit(1);
      if (error) throw error;
      const row = (data || [])[0];
      return row && row.sequence_number != null ? Number(row.sequence_number) : 0;
    },

    async createModule(row) {
      const insert = {
        slug: row.slug,
        title: row.title,
        item_kind: "module",
        publication_status: "draft",
        access_level: "free_member",
        language: row.language,
        knowledge_domain_id: row.knowledge_domain_id || null,
        sequence_number: row.sequence_number,
        module_code: row.module_code,
        sort_order: row.sequence_number,
        main_media_kind: "none",
        content_version: 1,
        metadata: {},
        updated_at: new Date().toISOString()
      };
      if (row.summary != null) insert.summary = row.summary;
      if (row.estimated_minutes != null) insert.estimated_minutes = row.estimated_minutes;
      const { data, error } = await client
        .from("learning_items")
        .insert(insert)
        .select(MODULE_COLUMNS)
        .single();
      if (error) throw error;
      return data;
    },

    /**
     * CSV import pre-check: every learning item that already uses one of the
     * sequence numbers, module codes or slugs. Lists are sent in chunks of 100.
     */
    async findLearningItemsForImport(filters) {
      const columns = "id,slug,title,item_kind,sequence_number,module_code,knowledge_domain_id,publication_status";
      const plan = [
        ["sequence_number", (filters && filters.sequence_numbers) || []],
        ["module_code", (filters && filters.module_codes) || []],
        ["slug", (filters && filters.slugs) || []]
      ];
      const byId = new Map();
      for (let p = 0; p < plan.length; p += 1) {
        const values = plan[p][1];
        for (let i = 0; i < values.length; i += 100) {
          const { data, error } = await client
            .from("learning_items")
            .select(columns)
            .in(plan[p][0], values.slice(i, i + 100));
          if (error) throw error;
          (data || []).forEach(function (row) {
            byId.set(row.id, row);
          });
        }
      }
      return Array.from(byId.values());
    },

    /** Of the given learning item ids, those with at least one HOS dimension link. */
    async listModuleIdsWithDimensions(ids) {
      const list = Array.isArray(ids) ? ids : [];
      const found = new Set();
      for (let i = 0; i < list.length; i += 100) {
        const { data, error } = await client
          .from("learning_item_dimensions")
          .select("learning_item_id")
          .in("learning_item_id", list.slice(i, i + 100));
        if (error) throw error;
        (data || []).forEach(function (row) {
          found.add(row.learning_item_id);
        });
      }
      return Array.from(found);
    },

    /** Member library: published modules, card columns only (never bodies, reviewers or rights). */
    async listPublishedLibraryModules(limit) {
      const { data, error } = await client
        .from("learning_items")
        .select(
          "id,slug,module_code,title,summary,language,estimated_minutes,knowledge_domain_id,main_media_kind,knowledge_types,item_kind,publication_status,is_published,access_level,sort_order,sequence_number"
        )
        .eq("item_kind", "module")
        .eq("publication_status", "published")
        .eq("is_published", true)
        .order("sort_order", { ascending: true })
        .limit(limit || 500);
      if (error) throw error;
      return data || [];
    },

    /** Dimension links for the given learning items, in chunks of 100. */
    async listLearningItemDimensionLinks(ids) {
      const list = Array.isArray(ids) ? ids : [];
      const out = [];
      for (let i = 0; i < list.length; i += 100) {
        const { data, error } = await client
          .from("learning_item_dimensions")
          .select("learning_item_id,dimension_id")
          .in("learning_item_id", list.slice(i, i + 100));
        if (error) throw error;
        (data || []).forEach(function (row) {
          out.push(row);
        });
      }
      return out;
    },

    async listLearningProgressForUser(userId, limit) {
      const { data, error } = await client
        .from("content_progress")
        .select("content_kind,content_key,content_id,declared_completed_at,updated_at")
        .eq("user_id", userId)
        .in("content_kind", ["learning_item", "module"])
        .limit(limit || 1000);
      if (error) throw error;
      return data || [];
    },

    async listSavedLearningItemsForUser(userId, limit) {
      const { data, error } = await client
        .from("saved_items")
        .select("item_id,item_key,saved_at")
        .eq("user_id", userId)
        .eq("item_kind", "learning_item")
        .limit(limit || 1000);
      if (error) throw error;
      return data || [];
    },

    async listRecentlyViewedLearningForUser(userId, limit) {
      const { data, error } = await client
        .from("recently_viewed")
        .select("item_id,item_key,viewed_at")
        .eq("user_id", userId)
        .eq("item_kind", "learning_item")
        .limit(limit || 1000);
      if (error) throw error;
      return data || [];
    },

    /**
     * Published modules with list fields only (no summary or lesson text), by
     * sequence. Feeds Home's Continue learning card, Saved, learning history and
     * the "X of N modules completed" count.
     */
    async listPublishedModuleIndex(limit) {
      const { data, error } = await client
        .from("learning_items")
        .select(MEMBER_MODULE_INDEX_COLUMNS)
        .eq("item_kind", "module")
        .eq("publication_status", "published")
        .eq("is_published", true)
        .order("sequence_number", { ascending: true })
        .limit(limit || 500);
      if (error) throw error;
      return data || [];
    },

    /** Member module page: one published free_member module, member-facing columns only. */
    async getPublishedModuleForMember(slug) {
      const { data, error } = await client
        .from("learning_items")
        .select(MEMBER_MODULE_COLUMNS)
        .eq("slug", slug)
        .eq("item_kind", "module")
        .eq("publication_status", "published")
        .eq("is_published", true)
        .eq("access_level", "free_member")
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async listPublishedPracticesByIds(ids) {
      const list = (Array.isArray(ids) ? ids : []).slice(0, 100);
      if (!list.length) return [];
      const { data, error } = await client
        .from("practices")
        .select("id,slug,title,duration_seconds,publication_status,is_published,sort_order")
        .in("id", list)
        .eq("publication_status", "published")
        .eq("is_published", true);
      if (error) throw error;
      return data || [];
    },

    async listPublishedModulesByIds(ids) {
      const list = (Array.isArray(ids) ? ids : []).slice(0, 100);
      if (!list.length) return [];
      const { data, error } = await client
        .from("learning_items")
        .select(MEMBER_MODULE_CARD_COLUMNS)
        .in("id", list)
        .eq("item_kind", "module")
        .eq("publication_status", "published")
        .eq("is_published", true);
      if (error) throw error;
      return data || [];
    },

    /** Previous / next navigation: published modules in one domain, by sequence. */
    async listPublishedModulesInDomain(domainId) {
      const { data, error } = await client
        .from("learning_items")
        .select("id,slug,title,language,sequence_number,item_kind,publication_status,is_published,access_level")
        .eq("knowledge_domain_id", domainId)
        .eq("item_kind", "module")
        .eq("publication_status", "published")
        .eq("is_published", true)
        .order("sequence_number", { ascending: true })
        .limit(500);
      if (error) throw error;
      return data || [];
    },

    /**
     * Sets or clears declared completion for one member and one module.
     * Only these columns are written, so measured completion and playback stay as they are.
     */
    async setLearningDeclaredCompletion(userId, patch) {
      const { data, error } = await client
        .from("content_progress")
        .upsert(
          {
            user_id: userId,
            content_kind: "learning_item",
            content_key: patch.content_key,
            content_id: patch.content_id || null,
            declared_completed_at: patch.declared_completed_at || null,
            updated_at: new Date().toISOString()
          },
          { onConflict: "user_id,content_kind,content_key" }
        )
        .select("content_kind,content_key,content_id,declared_completed_at,updated_at")
        .single();
      if (error) throw error;
      return data;
    },

    /**
     * Returns null when no row matched (wrong id, or the expected status /
     * content_version no longer match because someone else saved first).
     */
    async updateModule(moduleId, patch, opts) {
      const payload = { updated_at: new Date().toISOString() };
      MODULE_UPDATABLE.forEach(function (key) {
        if (patch && Object.prototype.hasOwnProperty.call(patch, key)) payload[key] = patch[key];
      });
      let query = client
        .from("learning_items")
        .update(payload)
        .eq("id", moduleId)
        .eq("item_kind", "module");
      if (opts && opts.expected_status) query = query.eq("publication_status", opts.expected_status);
      if (opts && opts.expected_content_version != null) {
        query = query.eq("content_version", opts.expected_content_version);
      }
      const { data, error } = await query.select(MODULE_COLUMNS).maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async listModuleLinks(moduleId) {
      const out = { dimension_ids: [], practice_ids: [], related_ids: [] };
      const plan = [
        ["dimensions", "dimension_ids"],
        ["practices", "practice_ids"],
        ["related", "related_ids"]
      ];
      for (let i = 0; i < plan.length; i += 1) {
        const cfg = MODULE_LINK_TABLES[plan[i][0]];
        const { data, error } = await client
          .from(cfg.table)
          .select(cfg.column)
          .eq("learning_item_id", moduleId);
        if (error) throw error;
        out[plan[i][1]] = (data || []).map(function (row) {
          return row[cfg.column];
        });
      }
      return out;
    },

    /**
     * Replace one link set. New rows go in first (ON CONFLICT DO NOTHING), then
     * rows outside the new set are removed, so a failure part-way leaves a
     * superset rather than losing links.
     */
    async replaceModuleLinkSet(moduleId, kind, ids) {
      const cfg = MODULE_LINK_TABLES[kind];
      if (!cfg) throw new Error("unknown_link_kind");
      const list = Array.isArray(ids) ? ids : [];
      if (list.length) {
        const rows = list.map(function (value) {
          const row = { learning_item_id: moduleId };
          row[cfg.column] = value;
          return row;
        });
        const { error: insertError } = await client
          .from(cfg.table)
          .upsert(rows, { onConflict: "learning_item_id," + cfg.column, ignoreDuplicates: true });
        if (insertError) throw insertError;
        const { error: deleteError } = await client
          .from(cfg.table)
          .delete()
          .eq("learning_item_id", moduleId)
          .not(cfg.column, "in", "(" + list.map(quotePostgrestFilterValue).join(",") + ")");
        if (deleteError) throw deleteError;
        return;
      }
      const { error } = await client.from(cfg.table).delete().eq("learning_item_id", moduleId);
      if (error) throw error;
    },

    /** Picker lists: published practices and every module (id, title, code / slug only). */
    async listModuleLinkOptions() {
      const practices = await client
        .from("practices")
        .select("id,slug,title")
        .eq("publication_status", "published")
        .order("title", { ascending: true })
        .limit(500);
      if (practices.error) throw practices.error;
      const modules = await client
        .from("learning_items")
        .select("id,slug,title,module_code")
        .eq("item_kind", "module")
        .order("sequence_number", { ascending: true })
        .limit(1000);
      if (modules.error) throw modules.error;
      return { practices: practices.data || [], modules: modules.data || [] };
    },

    async listKnowledgeDomains() {
      const { data, error } = await client
        .from("knowledge_domains")
        .select("id,slug,title_en,title_hi,sort_order")
        .order("sort_order", { ascending: true });
      if (error) throw error;
      return data || [];
    },

    async listHosDimensions() {
      const { data, error } = await client
        .from("hos_dimensions")
        .select("id,key,title_en,title_hi,sort_order")
        .order("sort_order", { ascending: true });
      if (error) throw error;
      return data || [];
    },

    async listPracticePublicationByIds(ids) {
      const list = Array.isArray(ids) ? ids : [];
      if (!list.length) return [];
      const { data, error } = await client
        .from("practices")
        .select("id,slug,title,publication_status")
        .in("id", list);
      if (error) throw error;
      return data || [];
    },

    async listLearningItemKindsByIds(ids) {
      const list = Array.isArray(ids) ? ids : [];
      if (!list.length) return [];
      const { data, error } = await client
        .from("learning_items")
        .select("id,slug,title,item_kind,publication_status")
        .in("id", list);
      if (error) throw error;
      return data || [];
    },

    // ---- Part 7 Step 9: learning pathways ------------------------------------

    async listPathwaysAdmin(opts) {
      let query = client.from("learning_pathways").select(PATHWAY_COLUMNS);
      if (opts && opts.status) query = query.eq("publication_status", opts.status);
      const { data, error } = await query.order("sort_order", { ascending: true }).limit((opts && opts.limit) || 500);
      if (error) throw error;
      return data || [];
    },

    async getPathwayById(pathwayId) {
      const { data, error } = await client
        .from("learning_pathways")
        .select(PATHWAY_COLUMNS)
        .eq("id", pathwayId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async findPathwayBySlug(slug) {
      const { data, error } = await client.from("learning_pathways").select("id,slug").eq("slug", slug).maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async createPathway(row) {
      const { data, error } = await client
        .from("learning_pathways")
        .insert({
          slug: row.slug,
          title: row.title,
          description: row.description != null ? row.description : null,
          language: row.language,
          publication_status: "draft"
        })
        .select(PATHWAY_COLUMNS)
        .single();
      if (error) throw error;
      return data;
    },

    /**
     * Returns null when no row matched: wrong id, or expected_status /
     * expected_updated_at no longer match because someone else saved first.
     * The database trigger sets updated_at on every update.
     */
    async updatePathway(pathwayId, patch, opts) {
      const payload = { updated_at: new Date().toISOString() };
      PATHWAY_UPDATABLE.forEach(function (key) {
        if (patch && Object.prototype.hasOwnProperty.call(patch, key)) payload[key] = patch[key];
      });
      let query = client.from("learning_pathways").update(payload).eq("id", pathwayId);
      if (opts && opts.expected_status) query = query.eq("publication_status", opts.expected_status);
      if (opts && opts.expected_updated_at) query = query.eq("updated_at", opts.expected_updated_at);
      const { data, error } = await query.select(PATHWAY_COLUMNS).maybeSingle();
      if (error) throw error;
      return data || null;
    },

    /** Items of the given pathways, by position. */
    async listPathwayItems(pathwayIds) {
      const list = Array.isArray(pathwayIds) ? pathwayIds : [];
      const out = [];
      for (const part of chunked(list, IN_CHUNK)) {
        const { data, error } = await client
          .from("learning_pathway_items")
          .select(PATHWAY_ITEM_COLUMNS)
          .in("pathway_id", part)
          .order("position", { ascending: true })
          .limit(5000);
        if (error) throw error;
        (data || []).forEach(function (row) {
          out.push(row);
        });
      }
      return out;
    },

    /** Pathway ids that contain one learning item (module page "Part of"). */
    async listPathwayIdsForItem(itemId) {
      const { data, error } = await client
        .from("learning_pathway_items")
        .select("pathway_id")
        .eq("learning_item_id", itemId)
        .limit(100);
      if (error) throw error;
      return (data || []).map(function (row) {
        return row.pathway_id;
      });
    },

    /**
     * Replace the ordered module list. Rows leaving the list go first, then one
     * upsert writes every position. Position uniqueness is DEFERRABLE INITIALLY
     * DEFERRED, so reordering inside that single statement is allowed. A failure
     * between the two calls leaves only rows that were meant to stay.
     */
    async replacePathwayItems(pathwayId, ids) {
      const list = Array.isArray(ids) ? ids : [];
      if (!list.length) {
        const { error } = await client.from("learning_pathway_items").delete().eq("pathway_id", pathwayId);
        if (error) throw error;
        return;
      }
      const { error: deleteError } = await client
        .from("learning_pathway_items")
        .delete()
        .eq("pathway_id", pathwayId)
        .not("learning_item_id", "in", "(" + list.map(quotePostgrestFilterValue).join(",") + ")");
      if (deleteError) throw deleteError;
      const rows = list.map(function (itemId, index) {
        return { pathway_id: pathwayId, learning_item_id: itemId, position: index + 1 };
      });
      const { error: upsertError } = await client
        .from("learning_pathway_items")
        .upsert(rows, { onConflict: "pathway_id,learning_item_id" });
      if (upsertError) throw upsertError;
    },

    /** Kind and publication of learning items, for the pathway editor and publish check. */
    async listModuleStatusByIds(ids) {
      const list = Array.isArray(ids) ? ids : [];
      const out = [];
      for (const part of chunked(list, IN_CHUNK)) {
        const { data, error } = await client.from("learning_items").select(PATHWAY_MODULE_COLUMNS).in("id", part);
        if (error) throw error;
        (data || []).forEach(function (row) {
          out.push(row);
        });
      }
      return out;
    },

    async listPublishedPathways(limit) {
      const { data, error } = await client
        .from("learning_pathways")
        .select(PATHWAY_COLUMNS)
        .eq("publication_status", "published")
        .order("sort_order", { ascending: true })
        .limit(limit || 100);
      if (error) throw error;
      return data || [];
    },

    async getPublishedPathwayBySlug(slug) {
      const { data, error } = await client
        .from("learning_pathways")
        .select(PATHWAY_COLUMNS)
        .eq("slug", slug)
        .eq("publication_status", "published")
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    // ---- Part 7 Step 9: IP register (service role only) ----------------------

    /** archived: "exclude" (default), "include" or "only". */
    async listIpAssets(opts) {
      const archived = (opts && opts.archived) || "exclude";
      let query = client.from("ip_assets").select(IP_ASSET_COLUMNS);
      if (archived === "only") query = query.not("archived_at", "is", null);
      else if (archived !== "include") query = query.is("archived_at", null);
      const { data, error } = await query.order("asset_code", { ascending: true }).limit((opts && opts.limit) || 1000);
      if (error) throw error;
      return data || [];
    },

    async getIpAssetById(assetId) {
      const { data, error } = await client.from("ip_assets").select(IP_ASSET_COLUMNS).eq("id", assetId).maybeSingle();
      if (error) throw error;
      return data || null;
    },

    /** Highest CSL-IP-### number in use (archived included), or 0. Codes are fixed width, so text order works. */
    async getMaxIpAssetNumber() {
      const { data, error } = await client
        .from("ip_assets")
        .select("asset_code")
        .order("asset_code", { ascending: false })
        .limit(1);
      if (error) throw error;
      const row = (data || [])[0];
      const match = row && /^CSL-IP-(\d{3})$/.exec(String(row.asset_code || ""));
      return match ? Number(match[1]) : 0;
    },

    async createIpAsset(row) {
      const { data, error } = await client
        .from("ip_assets")
        .insert({
          asset_code: row.asset_code,
          title: row.title,
          asset_type: row.asset_type,
          status: row.status,
          legal_entity: row.legal_entity != null ? row.legal_entity : null,
          reference_number: row.reference_number != null ? row.reference_number : null,
          notes: row.notes != null ? row.notes : null,
          created_by: row.created_by || null
        })
        .select(IP_ASSET_COLUMNS)
        .single();
      if (error) throw error;
      return data;
    },

    /** Returns null when no row matched (wrong id, or updated_at changed since it was read). */
    async updateIpAsset(assetId, patch, opts) {
      const payload = { updated_at: new Date().toISOString() };
      IP_ASSET_UPDATABLE.forEach(function (key) {
        if (patch && Object.prototype.hasOwnProperty.call(patch, key)) payload[key] = patch[key];
      });
      let query = client.from("ip_assets").update(payload).eq("id", assetId);
      if (opts && opts.expected_updated_at) query = query.eq("updated_at", opts.expected_updated_at);
      const { data, error } = await query.select(IP_ASSET_COLUMNS).maybeSingle();
      if (error) throw error;
      return data || null;
    },

    /** Link rows for the given assets, or every link row when assetIds is not given (export). */
    async listIpAssetLinks(assetIds) {
      const out = { modules: [], practices: [] };
      const plan = [
        ["modules", IP_LINK_TABLES.modules],
        ["practices", IP_LINK_TABLES.practices]
      ];
      for (let i = 0; i < plan.length; i += 1) {
        const cfg = plan[i][1];
        const parts = Array.isArray(assetIds) ? chunked(assetIds, IN_CHUNK) : [null];
        for (const part of parts) {
          if (part && !part.length) continue;
          let query = client.from(cfg.table).select("ip_asset_id," + cfg.column);
          if (part) query = query.in("ip_asset_id", part);
          const { data, error } = await query.limit(10000);
          if (error) throw error;
          (data || []).forEach(function (row) {
            out[plan[i][0]].push({ ip_asset_id: row.ip_asset_id, target_id: row[cfg.column] });
          });
        }
      }
      return out;
    },

    /** Same order as replaceModuleLinkSet: add first, then remove, so a failure leaves a superset. */
    async replaceIpAssetLinkSet(assetId, kind, ids) {
      const cfg = IP_LINK_TABLES[kind];
      if (!cfg) throw new Error("unknown_link_kind");
      const list = Array.isArray(ids) ? ids : [];
      if (list.length) {
        const rows = list.map(function (value) {
          const row = { ip_asset_id: assetId };
          row[cfg.column] = value;
          return row;
        });
        const { error: insertError } = await client
          .from(cfg.table)
          .upsert(rows, { onConflict: "ip_asset_id," + cfg.column, ignoreDuplicates: true });
        if (insertError) throw insertError;
        const { error: deleteError } = await client
          .from(cfg.table)
          .delete()
          .eq("ip_asset_id", assetId)
          .not(cfg.column, "in", "(" + list.map(quotePostgrestFilterValue).join(",") + ")");
        if (deleteError) throw deleteError;
        return;
      }
      const { error } = await client.from(cfg.table).delete().eq("ip_asset_id", assetId);
      if (error) throw error;
    },

    /** IP link pickers: every module and every practice, whatever their status. */
    async listIpLinkOptions() {
      const modules = await client
        .from("learning_items")
        .select("id,slug,title,module_code,publication_status")
        .eq("item_kind", "module")
        .order("sequence_number", { ascending: true })
        .limit(1000);
      if (modules.error) throw modules.error;
      const practices = await client
        .from("practices")
        .select("id,slug,title,publication_status")
        .order("title", { ascending: true })
        .limit(1000);
      if (practices.error) throw practices.error;
      return { modules: modules.data || [], practices: practices.data || [] };
    },

    async listKnowledgeRevisions(moduleId, opts) {
      const { data, error } = await client
        .from("knowledge_revisions")
        .select(REVISION_LIST_COLUMNS)
        .eq("learning_item_id", moduleId)
        .order("version", { ascending: false })
        .limit((opts && opts.limit) || 50);
      if (error) throw error;
      return data || [];
    },

    /** knowledge_revisions is INSERT/SELECT only: plain insert, never upsert. */
    async insertKnowledgeRevision(row) {
      const { data, error } = await client
        .from("knowledge_revisions")
        .insert({
          learning_item_id: row.learning_item_id,
          version: row.version,
          change_summary: row.change_summary || null,
          snapshot: row.snapshot || {},
          edited_by: row.edited_by || null,
          approved_by: row.approved_by || null
        })
        .select("id,learning_item_id,version,created_at")
        .single();
      if (error) throw error;
      return data;
    },

    async listRecommendationTargets(opts) {
      const interests = (opts && opts.interests) || [];
      const limit = (opts && opts.limit) || 4;
      const rows = await this.listRecommendationMapActive({
        limit: Math.max(limit * 3, 12)
      });
      const interestSet = {};
      for (let i = 0; i < interests.length; i += 1) {
        interestSet[String(interests[i]).toLowerCase()] = true;
      }
      const matched = [];
      const fallback = [];
      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i];
        const src = String(row.source_value || "").toLowerCase();
        if (row.source_kind === "interest" && interestSet[src]) matched.push(row);
        else fallback.push(row);
      }
      return matched.concat(fallback).slice(0, limit);
    },

    async listRecommendationMapActive(opts) {
      const limit = (opts && opts.limit) || 80;
      const { data, error } = await client
        .from("recommendation_map")
        .select("*")
        .eq("is_active", true)
        .order("weight", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data || [];
    },

    async listNewestPublishedPractices(limit) {
      const { data, error } = await client
        .from("practices")
        .select("*")
        .eq("is_published", true)
        .order("created_at", { ascending: false })
        .limit(limit || 4);
      if (error) throw error;
      return data || [];
    },

    /** Home fallback: newest published free_member modules, list fields only. */
    async listNewestPublishedLearningItems(limit) {
      const { data, error } = await client
        .from("learning_items")
        .select(MEMBER_MODULE_INDEX_COLUMNS)
        .eq("item_kind", "module")
        .eq("publication_status", "published")
        .eq("is_published", true)
        .eq("access_level", "free_member")
        .order("created_at", { ascending: false })
        .limit(limit || 4);
      if (error) throw error;
      return data || [];
    },

    /**
     * Insights tags only — never assessment answers.
     * Caller must gate on assessment_processing consent.
     */
    async getLatestAssessmentInsightsForSuggestions(userId) {
      const { data, error } = await client
        .from("assessment_records")
        .select("id,assessment_key,status,insights,completed_at,updated_at")
        .eq("user_id", userId)
        .eq("status", "completed")
        .order("completed_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        id: data.id,
        assessment_key: data.assessment_key,
        status: data.status,
        insights: data.insights || {},
        completed_at: data.completed_at || null
      };
    },

    async listContentProgressForUser(userId, opts) {
      const limit = (opts && opts.limit) || 5;
      let query = client
        .from("content_progress")
        .select("*")
        .eq("user_id", userId)
        .order("updated_at", { ascending: false })
        .limit(limit);
      if (opts && opts.incompleteOnly) {
        query = query.eq("completed", false);
      }
      const { data, error } = await query;
      if (error) throw error;
      return data || [];
    },

    async listSavedItemsForUser(userId, opts) {
      const limit = (opts && opts.limit) || 5;
      const { data, error } = await client
        .from("saved_items")
        .select("*")
        .eq("user_id", userId)
        .order("saved_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data || [];
    },

    async listMemberActivitySince(userId, sinceIso, opts) {
      const limit = (opts && opts.limit) || 12;
      const { data, error } = await client
        .from("member_activity_events")
        .select("event_type,subject_kind,subject_key,subject_id,occurred_at,metadata,dedupe_key")
        .eq("user_id", userId)
        .gte("occurred_at", sinceIso)
        .order("occurred_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data || [];
    },

    async insertActivityEvent(row) {
      const { data, error } = await client
        .from("member_activity_events")
        .insert({
          user_id: row.user_id,
          event_type: row.event_type,
          subject_kind: row.subject_kind || null,
          subject_id: row.subject_id || null,
          subject_key: row.subject_key || null,
          dedupe_key: row.dedupe_key,
          metadata: row.metadata || {},
          occurred_at: row.occurred_at || new Date().toISOString()
        })
        .select("*")
        .maybeSingle();
      if (error) {
        if (error.code === "23505") {
          return { duplicate: true, row: null };
        }
        throw error;
      }
      return { duplicate: false, row: data || null };
    },

    async getContentProgress(userId, contentKind, contentKey) {
      const { data, error } = await client
        .from("content_progress")
        .select("*")
        .eq("user_id", userId)
        .eq("content_kind", contentKind)
        .eq("content_key", contentKey)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async upsertContentProgress(userId, patch) {
      const row = {
        user_id: userId,
        content_kind: patch.content_kind,
        content_key: patch.content_key,
        content_id: patch.content_id || null,
        position_seconds: patch.position_seconds != null ? patch.position_seconds : 0,
        playback_seconds: patch.playback_seconds != null ? patch.playback_seconds : 0,
        progress_pct: patch.progress_pct != null ? patch.progress_pct : 0,
        completed: !!patch.completed,
        completed_on: patch.completed_on || null,
        completed_at: patch.completed_at || null,
        last_position: patch.last_position != null ? String(patch.last_position) : null,
        metadata: patch.metadata || {},
        updated_at: new Date().toISOString()
      };
      const { data, error } = await client
        .from("content_progress")
        .upsert(row, { onConflict: "user_id,content_kind,content_key" })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async upsertSavedItem(row) {
      const { data, error } = await client
        .from("saved_items")
        .upsert(
          {
            user_id: row.user_id,
            item_kind: row.item_kind,
            item_id: row.item_id,
            item_key: row.item_key || null,
            metadata: row.metadata || {},
            saved_at: row.saved_at || new Date().toISOString()
          },
          { onConflict: "user_id,item_kind,item_id" }
        )
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async deleteSavedItem(userId, itemKind, itemId) {
      const { error } = await client
        .from("saved_items")
        .delete()
        .eq("user_id", userId)
        .eq("item_kind", itemKind)
        .eq("item_id", itemId);
      if (error) throw error;
      return true;
    },

    async upsertRecentlyViewed(row) {
      const { data, error } = await client
        .from("recently_viewed")
        .upsert(
          {
            user_id: row.user_id,
            item_kind: row.item_kind,
            item_id: row.item_id,
            item_key: row.item_key || null,
            metadata: row.metadata || {},
            viewed_at: row.viewed_at || new Date().toISOString()
          },
          { onConflict: "user_id,item_kind,item_id" }
        )
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async listRecentlyViewedForUser(userId, opts) {
      const limit = (opts && opts.limit) || 20;
      const { data, error } = await client
        .from("recently_viewed")
        .select("*")
        .eq("user_id", userId)
        .order("viewed_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data || [];
    },

    async getModuleStatus(moduleKey) {
      const { data, error } = await client
        .from("module_status")
        .select("*")
        .eq("module_key", moduleKey)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async listModuleStatuses() {
      const { data, error } = await client.from("module_status").select("*").order("module_key");
      if (error) throw error;
      return data || [];
    },

    async upsertModuleStatus(row) {
      const payload = {
        module_key: row.module_key,
        status: row.status,
        label: row.label || null,
        metadata: row.metadata || {},
        updated_at: new Date().toISOString()
      };
      const { data, error } = await client
        .from("module_status")
        .upsert(payload, { onConflict: "module_key" })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async listFeaturedSchedule(opts) {
      const from = (opts && opts.from_date) || null;
      const limit = (opts && opts.limit) || 30;
      let query = client
        .from("featured_schedule")
        .select("*")
        .order("schedule_date", { ascending: true })
        .limit(limit);
      if (from) query = query.gte("schedule_date", from);
      const { data, error } = await query;
      if (error) throw error;
      return data || [];
    },

    async upsertFeaturedSchedule(row) {
      const existing = await client
        .from("featured_schedule")
        .select("*")
        .eq("schedule_date", row.schedule_date)
        .eq("practice_id", row.practice_id)
        .maybeSingle();
      if (existing.error) throw existing.error;
      if (existing.data) {
        const { data, error } = await client
          .from("featured_schedule")
          .update({
            learning_item_id: row.learning_item_id || null,
            headline: row.headline || null,
            sort_order: row.sort_order || 0,
            is_published: row.is_published !== false,
            metadata: Object.assign({}, existing.data.metadata || {}, row.metadata || {}),
            updated_at: new Date().toISOString()
          })
          .eq("id", existing.data.id)
          .select("*")
          .single();
        if (error) throw error;
        return data;
      }
      const { data, error } = await client
        .from("featured_schedule")
        .insert({
          schedule_date: row.schedule_date,
          practice_id: row.practice_id,
          learning_item_id: row.learning_item_id || null,
          headline: row.headline || null,
          sort_order: row.sort_order || 0,
          is_published: row.is_published !== false,
          metadata: row.metadata || {}
        })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async listAnnouncements(opts) {
      const limit = (opts && opts.limit) || 20;
      const { data, error } = await client
        .from("announcements")
        .select("*")
        .order("updated_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data || [];
    },

    async listActiveAnnouncements(opts) {
      const now = (opts && opts.nowIso) || new Date().toISOString();
      const audience = (opts && opts.audience) || null;
      let query = client
        .from("announcements")
        .select("*")
        .eq("is_published", true)
        .order("updated_at", { ascending: false })
        .limit((opts && opts.limit) || 5);
      const { data, error } = await query;
      if (error) throw error;
      return (data || []).filter(function (row) {
        if (row.starts_at && String(row.starts_at) > now) return false;
        if (row.ends_at && String(row.ends_at) < now) return false;
        if (audience && row.audience && row.audience !== "all_members" && row.audience !== audience) {
          return false;
        }
        return true;
      });
    },

    async upsertAnnouncement(row) {
      const payload = {
        slug: row.slug,
        title: row.title,
        body: row.body || "",
        starts_at: row.starts_at || null,
        ends_at: row.ends_at || null,
        is_published: row.is_published !== false,
        audience: row.audience || "all_members",
        metadata: row.metadata || {},
        updated_at: new Date().toISOString()
      };
      const { data, error } = await client
        .from("announcements")
        .upsert(payload, { onConflict: "slug" })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async listDashboardSections() {
      const { data, error } = await client
        .from("dashboard_sections")
        .select("*")
        .order("sort_order", { ascending: true });
      if (error) throw error;
      return data || [];
    },

    async upsertDashboardSection(row) {
      const payload = {
        section_key: row.section_key,
        title: row.title || row.section_key,
        sort_order: row.sort_order || 0,
        is_enabled: row.is_enabled !== false,
        metadata: row.metadata || {},
        updated_at: new Date().toISOString()
      };
      const { data, error } = await client
        .from("dashboard_sections")
        .upsert(payload, { onConflict: "section_key" })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async listRecommendationMapAll(opts) {
      const limit = (opts && opts.limit) || 100;
      const { data, error } = await client
        .from("recommendation_map")
        .select("*")
        .order("weight", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data || [];
    },

    async upsertRecommendationMap(row) {
      const payload = {
        map_key: row.map_key,
        source_kind: row.source_kind,
        source_value: row.source_value,
        target_kind: row.target_kind,
        target_ref: row.target_ref,
        weight: row.weight || 0,
        is_active: row.is_active !== false,
        metadata: row.metadata || {},
        updated_at: new Date().toISOString()
      };
      const { data, error } = await client
        .from("recommendation_map")
        .upsert(payload, {
          onConflict: "map_key,source_kind,source_value,target_kind,target_ref"
        })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    /** Check-in "Learn more": active tag rows for the given 'checkin:<area>' values pointing at learning items. */
    async listCheckinModuleTargets(sourceValues, limit) {
      if (!Array.isArray(sourceValues) || !sourceValues.length) return [];
      const { data, error } = await client
        .from("recommendation_map")
        .select(CHECKIN_MAP_COLUMNS)
        .eq("is_active", true)
        .eq("source_kind", "tag")
        .eq("target_kind", "learning_item")
        .in("source_value", sourceValues)
        .order("weight", { ascending: false })
        .limit(limit || 60);
      if (error) throw error;
      return data || [];
    },

    /** One module's check-in area rows (any map_key, active or not). */
    async listCheckinAreaRowsForModule(slug, sourceValues) {
      if (!slug || !Array.isArray(sourceValues) || !sourceValues.length) return [];
      const { data, error } = await client
        .from("recommendation_map")
        .select(CHECKIN_MAP_COLUMNS)
        .eq("source_kind", "tag")
        .eq("target_kind", "learning_item")
        .eq("target_ref", slug)
        .in("source_value", sourceValues);
      if (error) throw error;
      return data || [];
    },

    /**
     * Makes the module's check-in rows exactly opts.sourceValues (under opts.mapKey):
     * upserts those, then deletes this module's other check-in rows by id.
     * Rows with any other source or target are never touched.
     */
    async replaceCheckinAreaRowsForModule(slug, opts) {
      const all = opts.allSourceValues;
      const wanted = opts.sourceValues;
      const current = await this.listCheckinAreaRowsForModule(slug, all);
      if (wanted.length) {
        const now = new Date().toISOString();
        const { error } = await client
          .from("recommendation_map")
          .upsert(
            wanted.map(function (value) {
              return {
                map_key: opts.mapKey,
                source_kind: "tag",
                source_value: value,
                target_kind: "learning_item",
                target_ref: slug,
                is_active: true,
                updated_at: now
              };
            }),
            { onConflict: RECOMMENDATION_MAP_CONFLICT }
          )
          .select("id");
        if (error) throw error;
      }
      const staleIds = current
        .filter(function (row) {
          return !(row.map_key === opts.mapKey && wanted.indexOf(row.source_value) !== -1);
        })
        .map(function (row) {
          return row.id;
        })
        .filter(Boolean);
      if (staleIds.length) {
        const { error } = await client
          .from("recommendation_map")
          .delete()
          .in("id", staleIds)
          .eq("source_kind", "tag")
          .eq("target_kind", "learning_item")
          .eq("target_ref", slug);
        if (error) throw error;
      }
      const before = [];
      current.forEach(function (row) {
        if (row.is_active === true && before.indexOf(row.source_value) === -1) before.push(row.source_value);
      });
      return {
        added: wanted.filter(function (v) {
          return before.indexOf(v) === -1;
        }).length,
        removed: before.filter(function (v) {
          return wanted.indexOf(v) === -1;
        }).length
      };
    },

    async deactivateRecommendationMap(match) {
      const { data, error } = await client
        .from("recommendation_map")
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq("map_key", match.map_key)
        .eq("source_kind", match.source_kind)
        .eq("source_value", match.source_value)
        .eq("target_kind", match.target_kind)
        .eq("target_ref", match.target_ref)
        .select("*")
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async listProgramEnrollmentsForUser(userId, opts) {
      const limit = (opts && opts.limit) || 5;
      let query = client
        .from("program_enrollments")
        .select("*")
        .eq("user_id", userId)
        .order("enrolled_at", { ascending: false })
        .limit(limit);
      if (opts && opts.status) query = query.eq("status", opts.status);
      const { data, error } = await query;
      if (error) throw error;
      return data || [];
    },

    async listUpcomingAppointmentsForMember(userId, opts) {
      const limit = (opts && opts.limit) || 1;
      const nowIso = (opts && opts.nowIso) || new Date().toISOString();
      const { data, error } = await client
        .from("expert_appointments")
        .select("id,status,scheduled_start,scheduled_end,timezone,member_user_id,expert_user_id")
        .eq("member_user_id", userId)
        .in("status", ["scheduled", "requested", "confirmed"])
        .gte("scheduled_start", nowIso)
        .order("scheduled_start", { ascending: true })
        .limit(limit);
      if (error) throw error;
      return data || [];
    },

    countAppointmentDataForMember(userId) {
      return createAppointmentsStore(client).countAppointmentDataForMember(userId);
    },

    closeAppointmentsForAccount(userId) {
      return createAppointmentsStore(client).closeAppointmentsForAccount(userId);
    },

    /** Part 8 admin experts screen: experts, credentials, services, rules, blocks, settings. */
    expertsAdmin() {
      return createAdminExpertsStore(client);
    },

    /** Part 8 member booking: expert list, slots and the free booking call. */
    memberBooking() {
      return createMemberBookingStore(client);
    },

    getAppointmentForMember(memberUserId, appointmentId) {
      return createAppointmentsStore(client).getAppointmentForMember(memberUserId, appointmentId);
    },

    listAppointmentsForMember(memberUserId, opts) {
      return createAppointmentsStore(client).listAppointmentsForMember(memberUserId, opts);
    },

    async listCourseEnrollmentsForUser(userId, opts) {
      const limit = (opts && opts.limit) || 5;
      let query = client
        .from("course_enrollments")
        .select("*")
        .eq("user_id", userId)
        .order("enrolled_at", { ascending: false })
        .limit(limit);
      if (opts && opts.status) query = query.eq("status", opts.status);
      const { data, error } = await query;
      if (error) throw error;
      return data || [];
    },

    async listPublishedProductsByKind(productKind, opts) {
      const limit = (opts && opts.limit) || 5;
      const { data, error } = await client
        .from("products")
        .select("*")
        .eq("product_kind", productKind)
        .eq("is_published", true)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data || [];
    },

    async getProductById(productId) {
      const { data, error } = await client
        .from("products")
        .select("*")
        .eq("id", productId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async getProductBySku(sku) {
      const { data, error } = await client
        .from("products")
        .select("*")
        .eq("sku", sku)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async upsertProduct(row) {
      if (row.is_published && !row.legal_entity_id) {
        const err = new Error("product_inactive_until_legal_entity");
        err.code = "product_inactive_until_legal_entity";
        throw err;
      }
      const { data, error } = await client
        .from("products")
        .upsert(row, { onConflict: "sku" })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async createLegalEntity(row) {
      const { data, error } = await client
        .from("legal_entities")
        .insert({
          code: row.code,
          legal_name: row.legal_name,
          country_code: row.country_code || null,
          is_active: row.is_active !== false
        })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async findLegalEntityByCode(code) {
      const { data, error } = await client
        .from("legal_entities")
        .select("*")
        .eq("code", code)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async upsertServiceEntityMapping(row) {
      const { data: existing, error: findErr } = await client
        .from("service_entity_mapping")
        .select("*")
        .eq("service_code", row.service_code)
        .eq("legal_entity_id", row.legal_entity_id)
        .maybeSingle();
      if (findErr) throw findErr;
      if (existing) return existing;
      const { data, error } = await client
        .from("service_entity_mapping")
        .insert({
          service_code: row.service_code,
          legal_entity_id: row.legal_entity_id,
          effective_from: row.effective_from || new Date().toISOString().slice(0, 10),
          effective_to: row.effective_to || null
        })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async grantEntitlement(row) {
      if (
        (row.source === "order" || row.source === "subscription") &&
        !row.purchase_reference
      ) {
        const err = new Error("purchase_not_verified");
        err.code = "purchase_not_verified";
        throw err;
      }
      const { data, error } = await client
        .from("product_entitlements")
        .insert({
          user_id: row.user_id,
          product_id: row.product_id,
          source: row.source || "manual",
          starts_at: row.starts_at || new Date().toISOString(),
          ends_at: row.ends_at || null,
          status: row.status || "active",
          purchase_reference: row.purchase_reference || null,
          usage_limit: row.usage_limit == null ? null : row.usage_limit,
          usage_count: row.usage_count || 0
        })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async adminMemberTotals() {
      const { count: members, error: mErr } = await client
        .from("users")
        .select("id", { count: "exact", head: true });
      if (mErr) throw mErr;

      const { count: active, error: aErr } = await client
        .from("users")
        .select("id", { count: "exact", head: true })
        .eq("status", "active");
      if (aErr) throw aErr;

      const { data: contactRows, error: cErr } = await client
        .from("verified_contacts")
        .select("user_id");
      if (cErr) throw cErr;
      const verified = new Set((contactRows || []).map(function (r) {
        return r.user_id;
      })).size;

      const { data: paidEnts, error: pErr } = await client
        .from("product_entitlements")
        .select("user_id,source,purchase_reference,status,starts_at,ends_at")
        .eq("status", "active");
      if (pErr) throw pErr;
      const now = Date.now();
      const paidSet = new Set();
      (paidEnts || []).forEach(function (row) {
        if (row.ends_at && Date.parse(row.ends_at) <= now) return;
        if (row.starts_at && Date.parse(row.starts_at) > now) return;
        if (
          (row.source === "order" || row.source === "subscription") &&
          row.purchase_reference
        ) {
          paidSet.add(row.user_id);
        }
      });
      const { data: paidOrders, error: oErr } = await client
        .from("orders_payments")
        .select("user_id")
        .eq("status", "paid");
      if (oErr) throw oErr;
      (paidOrders || []).forEach(function (row) {
        paidSet.add(row.user_id);
      });

      return {
        members: members || 0,
        verified: verified,
        active: active || 0,
        paid: paidSet.size
      };
    },

    async adminSearchMembers(filters) {
      const f = filters || {};
      let query = client
        .from("users")
        .select(
          "id,display_id,status,registration_source,created_at,last_login_at,member_profiles(display_name,country_code,locale)"
        )
        .order("created_at", { ascending: false });

      if (f.display_id) query = query.eq("display_id", f.display_id);
      if (f.status) query = query.eq("status", f.status);
      if (f.source) query = query.eq("registration_source", f.source);
      if (f.created_from) query = query.gte("created_at", f.created_from);
      if (f.created_to) query = query.lte("created_at", f.created_to);

      const { data: usersData, error } = await query.limit(500);
      if (error) throw error;

      const userIds = (usersData || []).map(function (u) {
        return u.id;
      });
      if (!userIds.length) return { total: 0, rows: [] };

      const { data: contactRows, error: cErr } = await client
        .from("verified_contacts")
        .select("user_id,channel,value_normalized,is_primary")
        .in("user_id", userIds);
      if (cErr) throw cErr;

      const { data: entRows, error: eErr } = await client
        .from("product_entitlements")
        .select("user_id,product_id,status,starts_at,ends_at,source,purchase_reference,products(sku)")
        .in("user_id", userIds)
        .eq("status", "active");
      if (eErr) throw eErr;

      const now = Date.now();
      const contactsByUser = {};
      (contactRows || []).forEach(function (c) {
        if (!contactsByUser[c.user_id]) contactsByUser[c.user_id] = [];
        contactsByUser[c.user_id].push(c);
      });
      const skusByUser = {};
      const paidSet = new Set();
      (entRows || []).forEach(function (row) {
        if (row.ends_at && Date.parse(row.ends_at) <= now) return;
        if (row.starts_at && Date.parse(row.starts_at) > now) return;
        const sku = row.products && row.products.sku ? row.products.sku : null;
        if (sku) {
          if (!skusByUser[row.user_id]) skusByUser[row.user_id] = [];
          skusByUser[row.user_id].push(sku);
        }
        if (
          (row.source === "order" || row.source === "subscription") &&
          row.purchase_reference
        ) {
          paidSet.add(row.user_id);
        }
      });

      let rows = (usersData || []).map(function (u) {
        const profile = Array.isArray(u.member_profiles)
          ? u.member_profiles[0]
          : u.member_profiles;
        const list = contactsByUser[u.id] || [];
        const primary =
          list.find(function (c) {
            return c.is_primary;
          }) || list[0] || null;
        return {
          id: u.id,
          display_id: u.display_id,
          display_name: (profile && profile.display_name) || null,
          status: u.status,
          registration_source: u.registration_source || null,
          created_at: u.created_at,
          last_login_at: u.last_login_at || null,
          country_code: (profile && profile.country_code) || null,
          locale: (profile && profile.locale) || null,
          primary_contact_channel: primary ? primary.channel : null,
          primary_contact: primary ? primary.value_normalized : null,
          verified: list.length > 0,
          paid: paidSet.has(u.id),
          product_skus: skusByUser[u.id] || []
        };
      });

      if (f.country_code) {
        rows = rows.filter(function (r) {
          return r.country_code === f.country_code;
        });
      }
      if (f.q) {
        const q = f.q.toLowerCase();
        rows = rows.filter(function (r) {
          return (
            String(r.display_name || "").toLowerCase().indexOf(q) !== -1 ||
            String(r.display_id || "").toLowerCase().indexOf(q) !== -1
          );
        });
      }
      if (f.contact) {
        rows = rows.filter(function (r) {
          const list = contactsByUser[r.id] || [];
          return list.some(function (c) {
            return String(c.value_normalized || "").indexOf(f.contact) !== -1;
          });
        });
      }
      if (f.product) {
        const needle = f.product.toLowerCase();
        rows = rows.filter(function (r) {
          return (r.product_skus || []).some(function (sku) {
            return String(sku).toLowerCase().indexOf(needle) !== -1;
          });
        });
      }

      const total = rows.length;
      const slice = rows.slice(f.offset || 0, (f.offset || 0) + (f.limit || 25));
      return { total: total, rows: slice };
    },

    async adminMarketingExportRows(channel) {
      const { data: usersData, error } = await client
        .from("users")
        .select("id,display_id,status,member_profiles(locale,country_code)")
        .eq("status", "active");
      if (error) throw error;
      const userIds = (usersData || []).map(function (u) {
        return u.id;
      });
      if (!userIds.length) return [];

      const { data: prefs, error: pErr } = await client
        .from("notification_preferences")
        .select("*")
        .in("user_id", userIds);
      if (pErr) throw pErr;
      const prefsByUser = {};
      (prefs || []).forEach(function (p) {
        prefsByUser[p.user_id] = p;
      });

      const { data: events, error: eErr } = await client
        .from("consent_events")
        .select("user_id,consent_type,action,occurred_at")
        .eq("consent_type", channel)
        .in("user_id", userIds)
        .order("occurred_at", { ascending: false });
      if (eErr) throw eErr;
      const latestEvent = {};
      (events || []).forEach(function (ev) {
        if (!latestEvent[ev.user_id]) latestEvent[ev.user_id] = ev;
      });

      const { data: contactRows, error: cErr } = await client
        .from("verified_contacts")
        .select("user_id,channel,value_normalized,is_primary")
        .in("user_id", userIds);
      if (cErr) throw cErr;
      const contactsByUser = {};
      (contactRows || []).forEach(function (c) {
        if (!contactsByUser[c.user_id]) contactsByUser[c.user_id] = [];
        contactsByUser[c.user_id].push(c);
      });

      const out = [];
      (usersData || []).forEach(function (u) {
        let consented = false;
        let consentedAt = null;
        const ev = latestEvent[u.id];
        if (ev) {
          consented = ev.action === "accepted";
          consentedAt = ev.occurred_at;
        } else if (channel !== "marketing") {
          const p = prefsByUser[u.id];
          if (p && p[channel] === true) {
            consented = true;
            consentedAt = p.updated_at || null;
          }
        }
        if (!consented) return;

        const wantMobile = channel === "whatsapp_updates";
        const list = contactsByUser[u.id] || [];
        let contact = null;
        list.forEach(function (c) {
          if (wantMobile && c.channel === "mobile" && !contact) contact = c;
          if (!wantMobile && c.channel === "email") {
            if (c.is_primary) contact = c;
            else if (!contact) contact = c;
          }
        });
        if (!contact) return;
        const profile = Array.isArray(u.member_profiles)
          ? u.member_profiles[0]
          : u.member_profiles;
        out.push({
          display_id: u.display_id,
          locale: (profile && profile.locale) || null,
          country_code: (profile && profile.country_code) || null,
          contact_channel: contact.channel,
          contact: contact.value_normalized,
          consented_at: consentedAt
        });
      });
      return out;
    },

    async revokeSession(sessionId) {
      const { error } = await client
        .from("sessions")
        .update({ revoked_at: new Date().toISOString() })
        .eq("id", sessionId);
      if (error) throw error;
      return true;
    },

    async revokeAllSessionsForUser(userId) {
      const { data, error } = await client
        .from("sessions")
        .update({ revoked_at: new Date().toISOString() })
        .eq("user_id", userId)
        .is("revoked_at", null)
        .select("id");
      if (error) throw error;
      return (data && data.length) || 0;
    },

    async writeAuditLog(row) {
      const { data, error } = await client
        .from("audit_logs")
        .insert({
          actor_user_id: row.actor_user_id || null,
          subject_user_id: row.subject_user_id || null,
          action: row.action,
          resource_type: row.resource_type || null,
          resource_id: row.resource_id || null,
          details: row.details || {}
        })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async saveSignupAttribution(userId, attribution) {
      const { data, error } = await client
        .from("signup_attribution")
        .upsert(
          {
            user_id: userId,
            channel_key: attribution.channel_key || null,
            channel_label: attribution.channel_label || null,
            landing_path: attribution.landing_path || null,
            referrer_host: attribution.referrer_host || null,
            utm_source: attribution.utm_source || null,
            utm_medium: attribution.utm_medium || null,
            utm_campaign: attribution.utm_campaign || null,
            utm_content: attribution.utm_content || null,
            utm_term: attribution.utm_term || null,
            captured_at: attribution.captured_at || new Date().toISOString()
          },
          { onConflict: "user_id" }
        )
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async getSignupAttribution(userId) {
      const { data, error } = await client
        .from("signup_attribution")
        .select("*")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async insertAnalyticsEvent(row) {
      const { data, error } = await client
        .from("analytics_events")
        .insert({
          user_id: row.user_id || null,
          event_name: row.event_name,
          event_group: row.event_group || "activity",
          path: row.path || null,
          channel_key: row.channel_key || null,
          properties: row.properties || {}
        })
        .select("id")
        .single();
      if (error) throw error;
      return data;
    },

    async upsertTestPassword(userId, passwordHash) {
      const { data, error } = await client
        .from("test_passwords")
        .upsert(
          { user_id: userId, password_hash: passwordHash },
          { onConflict: "user_id" }
        )
        .select("user_id")
        .single();
      if (error) throw error;
      return data;
    },

    async getTestPassword(userId) {
      const { data, error } = await client
        .from("test_passwords")
        .select("user_id,password_hash,created_at")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async createEmailChangeRequest(row) {
      const { data, error } = await client
        .from("email_change_requests")
        .insert({
          user_id: row.user_id,
          old_email_hash: row.old_email_hash,
          new_email_normalized: row.new_email_normalized,
          new_email_display: row.new_email_display || row.new_email_normalized,
          expires_at: row.expires_at
        })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async getEmailChangeRequest(idValue) {
      const { data, error } = await client
        .from("email_change_requests")
        .select("*")
        .eq("id", idValue)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async updateEmailChangeRequest(idValue, patch) {
      const { data, error } = await client
        .from("email_change_requests")
        .update(patch)
        .eq("id", idValue)
        .select("*")
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async insertPracticeAnalyticsEvent(row) {
      const { data, error } = await client
        .from("practice_analytics_events")
        .insert({
          event_name: row.event_name,
          practice_id: row.practice_id,
          anon_id: row.anon_id
        })
        .select("id,event_name,practice_id,anon_id,created_at")
        .single();
      if (error) throw error;
      return data;
    },

    async listPracticeAnalyticsEvents() {
      const { data, error } = await client
        .from("practice_analytics_events")
        .select("id,event_name,practice_id,anon_id,created_at")
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return data || [];
    },

    async insertPracticeDiscomfortReport(row) {
      const contactOk = !!row.contact_ok;
      const payload = {
        practice_id: row.practice_id,
        content_version: Math.max(1, Math.floor(Number(row.content_version) || 1)),
        reason_code: row.reason_code,
        note: row.note == null || row.note === "" ? null : String(row.note),
        contact_ok: contactOk,
        user_id: contactOk ? row.user_id || null : null,
        status: "new",
        reviewed_by: null,
        reviewed_at: null
      };
      const { data, error } = await client
        .from("practice_discomfort_reports")
        .insert(payload)
        .select(
          "id,practice_id,content_version,reason_code,note,contact_ok,user_id,status,reviewed_by,reviewed_at,created_at"
        )
        .single();
      if (error) throw error;
      return data;
    },

    async listPracticeDiscomfortReports(opts) {
      const limit = Math.min(100, Math.max(1, Math.floor(Number((opts && opts.limit) || 100))));
      const { data, error } = await client
        .from("practice_discomfort_reports")
        .select(
          "id,practice_id,content_version,reason_code,note,contact_ok,user_id,status,reviewed_by,reviewed_at,created_at"
        )
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data || [];
    },

    async countNewPracticeDiscomfortReports() {
      const { count, error } = await client
        .from("practice_discomfort_reports")
        .select("id", { count: "exact", head: true })
        .eq("status", "new");
      if (error) throw error;
      return Number(count) || 0;
    },

    async getPracticeDiscomfortReport(reportId) {
      const { data, error } = await client
        .from("practice_discomfort_reports")
        .select(
          "id,practice_id,content_version,reason_code,note,contact_ok,user_id,status,reviewed_by,reviewed_at,created_at"
        )
        .eq("id", reportId)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async markPracticeDiscomfortReviewed(reportId, reviewerId, reviewedAt) {
      const at = reviewedAt || new Date().toISOString();
      const { data, error } = await client
        .from("practice_discomfort_reports")
        .update({
          status: "reviewed",
          reviewed_by: reviewerId || null,
          reviewed_at: at
        })
        .eq("id", reportId)
        .select(
          "id,practice_id,content_version,reason_code,note,contact_ok,user_id,status,reviewed_by,reviewed_at,created_at"
        )
        .maybeSingle();
      if (error) throw error;
      return data || null;
    },

    async replacePrimaryEmail(userId, newEmail) {
      const { data: existing, error: existingError } = await client
        .from("verified_contacts")
        .select("id,user_id")
        .eq("channel", "email")
        .eq("value_normalized", newEmail)
        .maybeSingle();
      if (existingError) throw existingError;
      if (existing && existing.user_id !== userId) {
        const err = new Error("duplicate_contact");
        err.code = "duplicate_contact";
        throw err;
      }

      const { data: primary, error: primaryError } = await client
        .from("verified_contacts")
        .select("*")
        .eq("user_id", userId)
        .eq("channel", "email")
        .order("is_primary", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (primaryError) throw primaryError;
      if (!primary) return null;

      const { data, error } = await client
        .from("verified_contacts")
        .update({
          value_normalized: newEmail,
          value_display: newEmail,
          verified_at: new Date().toISOString(),
          is_primary: true
        })
        .eq("id", primary.id)
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },

    async practiceAnalyticsMonthly(pMonth) {
      const { data, error } = await client.rpc("practice_analytics_monthly", {
        p_month: pMonth
      });
      if (error) throw new Error("practice_analytics_unavailable");
      const columns = [
        "practice_id",
        "practice_slug",
        "practice_title",
        "duration_seconds",
        "open_count",
        "play_count",
        "pause_count",
        "complete_count",
        "unique_listener_count",
        "streaming_file_bytes",
        "estimated_transfer_bytes",
        "estimated_listening_minutes"
      ];
      return (data || []).map(function (row) {
        const out = {};
        columns.forEach(function (key) {
          out[key] = row && Object.prototype.hasOwnProperty.call(row, key) ? row[key] : null;
        });
        return out;
      });
    },

    async practiceAnalyticsMonthlyTotals(pMonth) {
      const { data, error } = await client.rpc("practice_analytics_monthly_totals", {
        p_month: pMonth
      });
      if (error) throw new Error("practice_analytics_unavailable");
      const columns = [
        "open_count",
        "play_count",
        "pause_count",
        "complete_count",
        "unique_listener_count",
        "estimated_transfer_bytes",
        "transfer_size_unknown_practices",
        "estimated_listening_minutes"
      ];
      const row = Array.isArray(data) ? data[0] || {} : data || {};
      const out = {};
      columns.forEach(function (key) {
        out[key] = Object.prototype.hasOwnProperty.call(row, key) ? row[key] : null;
      });
      return out;
    },

    // ---- Part 7 Step 10: anonymous learning analytics ------------------------

    /** One row per event, module, learner and day; a repeat is ignored (ON CONFLICT DO NOTHING). */
    async insertLearningAnalyticsEvent(row) {
      const { error } = await client.from("learning_analytics_events").upsert(
        {
          event_name: row.event_name,
          learning_item_id: row.learning_item_id,
          anon_id: row.anon_id,
          event_date: row.event_date
        },
        { onConflict: "event_name,learning_item_id,anon_id,event_date", ignoreDuplicates: true }
      );
      if (error) throw error;
      return true;
    },

    async learningAnalyticsMonthly(pMonth) {
      const { data, error } = await client.rpc("learning_analytics_monthly", { p_month: pMonth });
      if (error) throw new Error("learning_analytics_unavailable");
      return (data || []).map(function (row) {
        const out = {};
        LEARNING_MONTHLY_COLUMNS.forEach(function (key) {
          out[key] = row && Object.prototype.hasOwnProperty.call(row, key) ? row[key] : null;
        });
        return out;
      });
    },

    async learningAnalyticsMonthlyTotals(pMonth) {
      const { data, error } = await client.rpc("learning_analytics_monthly_totals", { p_month: pMonth });
      if (error) throw new Error("learning_analytics_unavailable");
      const row = Array.isArray(data) ? data[0] || {} : data || {};
      const out = {};
      LEARNING_TOTALS_COLUMNS.forEach(function (key) {
        out[key] = Object.prototype.hasOwnProperty.call(row, key) ? row[key] : null;
      });
      return out;
    }
  };
}

module.exports = { createSupabaseAuthStore, LEARNING_MONTHLY_COLUMNS, LEARNING_TOTALS_COLUMNS };
