# CureSoulLife platform architecture

Documentation only. Describes the **target member platform** keyed by one **Member ID**, mapped onto routes that exist today. It does not claim that authentication, storage, payments or admin tooling are live.

**Status today:** the public site is static HTML/CSS/JS (`scripts/render-site.mjs`). Enquiries post to `/api/enquiry` (FormSubmit). `/login`, `/register` and `/my-account` are Coming Soon. `/app/` is a noindex PWA shell with no personal data. Legal pages remain drafts pending owner and legal approval.

Related docs: `docs/inventory.md` (live public catalogue), `docs/gap-analysis.md`, `docs/technical-audit.md`, `docs/design-system.md`.

---

## 1. Route map

### 1.1 Public (crawlable)

Listed in `sitemap.xml`. `robots.txt` allows `/` and disallows `/app/`.

| Area | Routes |
|---|---|
| Core | `/`, `/curesoullife`, `/human-transformation`, `/human-transformation/life-decoding`, `/human-operating-system`, `/knowledge`, `/research` |
| Experiences | `/experiences`, `/experiences/stories`, `/experiences/retreats`, `/guided-practices` |
| Guidance & practice topics | `/personal-guidance`, `/mentorship`, `/yoga-ayurveda`, `/yoga`, `/meditation`, `/ayurveda`, `/guidance/free-expert`, `/guidance/yoga-expert`, `/guidance/ayurveda-expert` |
| Learning & programs | `/academy`, `/academy/learning-pathways`, `/academy/human-operating-system-education`, `/programs`, `/programs/life-reset-7`, `/programs/life-reset-one-day`, `/programs/inner-balance-transformation`, `/programs/life-reset-check-in` |
| Community & about | `/community`, `/community/global-network`, `/about`, `/about/founder`, `/contact`, `/blog` (+ article routes) |
| Membership entry (Coming Soon) | `/membership/daily`, `/register`, `/login`, `/my-account`, `/help` |
| Legal drafts | `/privacy-policy`, `/terms-of-use`, `/wellness-disclaimer`, `/refund-cancellation` |

Public knowledge articles and published guides stay readable without login. Saving private results, practice history, enrolments or bookings — when those exist — requires a Member account.

### 1.2 Member app shell (not indexed)

Scope `/app/`. Every page: `noindex,nofollow`. Excluded from `sitemap.xml`.

| Shell route | Intended integration |
|---|---|
| `/app/` | Member home / dashboard |
| `/app/practices/` | Audio / guided practices |
| `/app/learn/` | Learning topics (capacity reserved) |
| `/app/assessment/` | Life Reset Check-in and related assessments |
| `/app/experts/` | Expert pathways and booking entry |
| `/app/academy/` | Course catalogue and progress |
| `/app/mentorship/` | Mentorship requests |
| `/app/programs/` | Program participation |
| `/app/membership/` | Membership status |
| `/app/progress/` | Aggregated progress (non-clinical) |
| `/app/payments/` | Payment history UI (no card data stored in app) |
| `/app/account/` | Profile and consents |
| `/app/offline.html` | Offline fallback (no personal cache) |

### 1.3 Planned authenticated / ops surfaces (not built)

| Surface | Purpose |
|---|---|
| Member APIs under a future `/api/member/*` (or equivalent) | Auth, profile, consents, progress — always scoped by Member ID |
| Expert workspace | Availability, appointment notes summary, assigned members (least privilege) |
| Instructor workspace | Course content ops, cohort progress aggregates |
| Admin console | Role grants, content publish, support, finance ops, privacy requests, audit |

URL renames of existing public paths require a 301 plan. Prefer additive routes.

---

## 2. Five roles and admin sub-roles

Every authenticated person is still a **Member** row with one **Member ID**. Elevated work is granted by **role assignments**, not by separate identity tables.

### 2.1 The five roles

| Role | Who | Primary surfaces | May access |
|---|---|---|---|
| **1. Visitor** | Unauthenticated public | Public site only | Published content; enquiry / Notify Me forms. No Member ID until Join Free completes. |
| **2. Member** | Free registered account | `/app/*`, `/my-account` (when live) | Own profile, own consents, own assessment results, own practice/course progress, own appointments and billing receipts. |
| **3. Expert** | Verified guidance practitioner (Yoga, Ayurveda, Free Expert pathways) | Expert workspace + limited `/app/experts` tools | Own calendar; appointments where they are the assigned expert; member fields **only** if the member consented to share for that engagement. No bulk export of assessment answers. |
| **4. Instructor** | Academy / program educator | Instructor workspace + `/app/academy` tools | Course catalogue they teach; enrolment and progress for their courses. Not health/assessment detail unless a separate consent and assignment exist. |
| **5. Admin** | Staff operator | Admin console | Scoped by **admin sub-role** below. Never implies unrestricted sensitive-data access. |

A person may hold more than one elevated role (for example Expert + Instructor). Visitor is the absence of authentication.

### 2.2 Admin sub-roles

| Sub-role | Scope |
|---|---|
| **Owner** | Break-glass: role grants, system config, legal hold. Dual-control for privacy exports/deletes where practical. |
| **Content** | Publish/unpublish public pages, knowledge, practices metadata, academy outlines. No member PII queues. |
| **Support** | Ticket/enquiry follow-up, account recovery assistance, non-sensitive membership status. No raw assessment answers by default. |
| **Scheduling** | Appointment types, expert calendars, no-show flags. Sees booking metadata; session notes only if policy allows for that booking. |
| **Finance** | Payments, refunds, subscriptions, invoices. Sees billing identity and amounts — not assessment content or practice audio transcripts. |
| **Privacy** | Consent records, DSAR/export/erase workflows, access reviews, retention jobs. Can unlock sensitive datasets under logged justification. |
| **Expert ops** | Verify/suspend Experts and Instructors, specialty tags, public profile flags. Does not read member assessment payloads for verification work. |

Sub-roles are additive permissions on the Admin role. All admin reads of sensitive tables write an **audit** row.

---

## 3. Data model around one Member ID

**Principle:** one stable `member_id` (UUID) is the foreign key for almost all personal records. Auth subject IDs, emails and phone numbers are attributes or linked credentials — not alternate primary keys for product data.

```
                    ┌─────────────────┐
                    │    members      │
                    │  member_id PK   │
                    └────────┬────────┘
         ┌───────────────────┼───────────────────┐
         ▼                   ▼                   ▼
   role_assignments    consent_records     credentials
         │                   │
         ▼                   ▼
   (Expert/Instructor/   sensitive unlock
    Admin + sub-roles)      flags
         │
         ├─► assessment_*          ├─► audio / practice_*
         ├─► course_*              ├─► appointments
         ├─► payments /            ├─► subscriptions
         │   invoices              └─► audit_events
         └─► enquiries (optional link after account exists)
```

### 3.1 Core tables

| Table | Keys / links | Purpose |
|---|---|---|
| `members` | `member_id` PK | Account status, display name, locale, created/closed timestamps. |
| `credentials` | `member_id` | Auth provider subject, password hash or SSO refs. Email unique when verified. |
| `member_profiles` | `member_id` | Non-sensitive preferences, timezone, public-safe fields. |
| `role_assignments` | `member_id`, `role`, optional `admin_sub_role`, `scope_id` | Grants Expert / Instructor / Admin (+ sub-role). |
| `consent_records` | `member_id`, `purpose`, `version`, `granted_at`, `revoked_at` | Purpose-based consent (see §4). |
| `audit_events` | `actor_member_id`, `subject_member_id`, `action`, `resource` | Who accessed or changed what. |

### 3.2 Domain tables (all carry `member_id` unless catalogue-only)

| Domain | Tables (logical) | Notes |
|---|---|---|
| Assessment | `assessment_definitions`, `assessment_sessions`, `assessment_answers`, `assessment_insights` | Answers and free text are **sensitive**. Insights are derived summaries; still member-scoped. Check-in is self-reflection, not a medical diagnostic. |
| Audio / practices | `practice_assets`, `practice_plays`, `practice_favourites` | Catalogue assets are global; plays/favourites use `member_id`. |
| Courses | `courses`, `course_modules`, `enrolments`, `lesson_progress`, `certificates` | Enrolments and progress keyed by `member_id`. |
| Appointments | `appointment_types`, `expert_availability`, `appointments`, `appointment_notes` | `member_id` (client) + `expert_member_id`. Notes are sensitive. |
| Payments | `payment_customers`, `payment_methods_refs`, `charges`, `refunds`, `invoices` | Store processor customer/payment intent IDs — **not** full PAN/CVV. Always `member_id`. |
| Subscriptions | `subscription_plans`, `subscriptions`, `subscription_events` | Plan catalogue global; subscription rows use `member_id`. |
| Admin / ops | `support_tickets`, `publish_revisions`, `expert_verifications`, `privacy_requests` | Tickets and privacy requests link `member_id` when known. |

Catalogue tables (`courses`, `practice_assets`, `assessment_definitions`, `subscription_plans`) do not require a Member ID. Anything that is about a person does.

### 3.3 Identity rules

- Create `member_id` at successful Join Free (when auth ships). Enquiry-only Notify Me does **not** create a Member.
- Soft-delete / anonymise: replace direct identifiers; retain payment/legal artefacts only as required by approved policy.
- Experts and Instructors are Members with role assignments; their professional profile is an extension row, not a second ID scheme.

---

## 4. Consent and sensitive-data access rules

### 4.1 Consent purposes (minimum set)

| Purpose code | Covers | Required before |
|---|---|---|
| `account_basic` | Account creation, login, service messages | Join Free |
| `enquiry_contact` | Contact / Notify Me delivery (current FormSubmit flow) | Form submit (draft Privacy acknowledgement today) |
| `assessment_store` | Saving check-in answers and private insights | Persisting assessment results |
| `share_with_expert` | Revealing agreed profile/assessment summary to an assigned Expert | Expert opening member detail for a booking |
| `share_with_instructor` | Revealing course-relevant progress to an Instructor | Instructor coaching views beyond aggregates |
| `marketing_email` | Optional product updates | Any non-transactional campaign |
| `analytics_non_pii` | Privacy-safe analytics labels only | Enabling non-essential tags if policy requires |
| `research_anonymised` | Future de-identified research exports | Any research extract |

Revocation stops new use. Already delivered emails or completed charges follow the approved retention schedule (not invented here; legal pages are drafts).

### 4.2 Sensitivity classes

| Class | Examples | Access |
|---|---|---|
| **Public** | Published articles, course titles, practice titles | Anyone |
| **Account** | Email, name, membership status | Self; Support (limited); Privacy; Owner |
| **Billing** | Amounts, invoices, processor IDs | Self; Finance; Privacy; Owner |
| **Sensitive reflective** | Assessment answers, appointment notes, free-text wellbeing reflections | Self; assigned Expert/Instructor **only with purpose consent**; Privacy with audit; Owner break-glass |
| **Prohibited in analytics** | Assessment answers, health-like free text, phone, email, raw messages | **Never** send to GA4/GTM event payloads. Site custom events are label-only (`join_free`, `login`, `check_in`, `guidance_enquiry`, `notify_me`). |

### 4.3 Enforcement rules

1. APIs authorize on `(actor_member_id, role, admin_sub_role, consent, resource.member_id)`.
2. Experts see only appointments (and consented fields) where `expert_member_id = actor`.
3. Instructors see only enrolments for courses they are assigned to teach.
4. Support does not get `assessment_answers` or `appointment_notes` unless Privacy elevates a ticket with reason codes.
5. Every sensitive read/export/delete emits `audit_events`.
6. Member app shell and service workers must not cache sensitive reflective payloads for offline use.
7. Public enquiry forms may collect email/phone for delivery; those values are not written to analytics and are not a Member ID until registration exists.

---

## 5. Integration points

Each integration is a boundary: product UI ↔ domain service ↔ tables keyed by `member_id`. Vendors below are **placeholders** until owner-approved choices are recorded.

### 5.1 Assessment

| Item | Detail |
|---|---|
| Public entry | `/programs/life-reset-check-in` (Coming Soon copy today) |
| Member UI | `/app/assessment/` |
| Service | Assessment service: start session, save answers, compute non-clinical insights |
| Data | `assessment_sessions`, `assessment_answers`, `assessment_insights` |
| Consent | `assessment_store`; optional `share_with_expert` |
| Analytics | Event name `check_in` only — no answers or scores in GA |
| Boundary | Not a medical diagnostic; no clinical coding in V1 design |

### 5.2 Audio (guided practices)

| Item | Detail |
|---|---|
| Public entry | `/guided-practices`, topic pages (`/meditation`, `/yoga`, …) |
| Member UI | `/app/practices/` |
| Service | Media CDN + play-head / completion API |
| Data | `practice_assets` (catalogue), `practice_plays`, `practice_favourites` |
| Rules | Publish audio only after file URL verified; no invented players on public pages |

### 5.3 Courses (Academy)

| Item | Detail |
|---|---|
| Public entry | `/academy`, `/academy/learning-pathways`, `/academy/human-operating-system-education` |
| Member UI | `/app/academy/`, `/app/learn/` |
| Service | Catalogue, enrolment, lesson progress, optional certificate metadata |
| Data | `courses`, `enrolments`, `lesson_progress`, `certificates` |
| Roles | Instructor manages assigned courses; Member sees own progress |
| Payments | Paid enrolment (when offered) goes through Payments + Subscriptions — no prices invented on static pages |

### 5.4 Appointments (guidance / experts / mentorship)

| Item | Detail |
|---|---|
| Public entry | `/personal-guidance`, `/mentorship`, `/guidance/*`, `/yoga-ayurveda` (enquiry today) |
| Member UI | `/app/experts/`, `/app/mentorship/` |
| Service | Scheduling: availability, booking, cancel/reschedule, reminders |
| Data | `appointments`, `expert_availability`, `appointment_notes` |
| Roles | Expert (assignee), Scheduling admin, Member (booker) |
| Consent | `share_with_expert` before notes or assessment summary are visible to the Expert |

### 5.5 Payments

| Item | Detail |
|---|---|
| Member UI | `/app/payments/` |
| Service | Payment processor (customer + payment intent / charge IDs only) |
| Data | `payment_customers`, `charges`, `refunds`, `invoices` |
| Roles | Member (own history), Finance admin |
| Rules | No raw card data in CureSoulLife databases or logs; refunds follow approved `/refund-cancellation` policy when that draft is approved |

### 5.6 Subscriptions

| Item | Detail |
|---|---|
| Public entry | `/membership/daily` (Coming Soon; no price published) |
| Member UI | `/app/membership/` |
| Service | Plan catalogue + recurring billing via processor subscriptions |
| Data | `subscription_plans`, `subscriptions`, `subscription_events` |
| Link | `member_id`; optional entitlement flags consumed by Courses, Audio, Appointments |

### 5.7 Admin

| Item | Detail |
|---|---|
| Surface | Future admin console (not in public sitemap) |
| Capabilities by sub-role | Content publish, Support queues, Scheduling, Finance, Privacy DSAR, Expert ops, Owner grants |
| Data | `role_assignments`, `audit_events`, `privacy_requests`, `publish_revisions`, `expert_verifications`, `support_tickets` |
| Integration | Read-only aggregates into dashboards; sensitive row access always audited and consent-aware |

### 5.8 Cross-cutting services

| Service | Role in architecture |
|---|---|
| Auth | Issues session/JWT bound to `member_id`; Join Free / Login pages become real when this ships |
| Consent | Source of truth for purpose flags checked by every sensitive API |
| Enquiry | Current `/api/enquiry` → FormSubmit; may later attach `member_id` if the sender is logged in |
| Analytics | GTM `GTM-WL45HBQ3` / GA4 `G-3SF371FSJL` — page views and label-only events; never email, phone, assessment or health payloads |
| Notifications | Transactional email/push using consented addresses only |

---

## 6. Current vs target

| Layer | Current | Target |
|---|---|---|
| Public routes | 54 static pages | Same URLs; richer data when approved |
| Member app | `/app/` shell, no personal storage | Authenticated UI on same paths |
| Identity | None | `members.member_id` |
| Roles | Not enforced | Five roles + admin sub-roles |
| Enquiries | FormSubmit email | Optional link to Member after login |
| Assessment / audio / courses / bookings / pay | Coming Soon or closed registration copy | Domain services in §5 |
| Legal | Drafts | Owner- and counsel-approved policies before broad processing claims |

---

## 7. Non-goals (documentation guardrails)

- Do not invent legal entity, retention periods, governing law, prices or medical claims in this architecture.
- Do not rename existing public URLs without a 301 list.
- Do not treat the `/app/` shell as a live data store.
- Do not send assessment answers, health-like content, phone or email to analytics.

---

*Generated for CureSoulLife.org planning on 8 December 2026. Implementation requires separate build work and approved privacy/legal text.*
