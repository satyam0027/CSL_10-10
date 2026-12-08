# CureSoulLife.org gap analysis

Compared the local public site (36 pages; see `docs/inventory.md`) with the requested product map. Site code was not changed for this document.

Status key:

- **Present** — dedicated public URL exists
- **Partial** — topic appears inside another page, unfinished, or registration closed
- **Missing** — no dedicated public URL

## Target map vs live routes

| Target | Status | Closest existing URL(s) | Gap |
|---|---|---|---|
| Institution | Present | `/curesoullife` (also About `/about`) | Covered. Primary institution narrative is on `/curesoullife`. |
| Human Operating System | Present | `/human-operating-system` | Covered. |
| Life Decoding | Present | `/human-transformation/life-decoding` | Covered. Nested under Human Transformation. |
| Life Reset Check-in | Missing | Related: `/programs/life-reset-7`, `/programs/life-reset-one-day` | No page named “Life Reset Check-in”. Existing Life Reset program pages describe developed experiences with **registration closed**. No check-in / follow-up product surface. |
| Knowledge | Present | `/knowledge` | Covered. Includes a local library search; Yoga / Meditation appear as **topic labels** inside domains, not as own routes. |
| Guided Practices | Partial | `/guided-practices` | Page exists and explains an audio-first library, but recordings stay unpublished until verified. Categories only (Rest & Sleep, Calm & Grounding, Awareness & Clarity). |
| Yoga | Missing | Mentions on `/knowledge` (Movement and Yoga), programs/retreats language, blog posts | No `/yoga` (or similar) knowledge/practice page. |
| Meditation | Missing | Mentions on `/knowledge`, `/guided-practices`, several blog articles | No `/meditation` page. Guided Practices is the nearest unfinished home. |
| Ayurveda | Missing | Mentioned in blog content (e.g. unbreakable-mindset article); not a site section | No `/ayurveda` page or Knowledge domain dedicated to Ayurveda. |
| Blog | Present | `/blog` + 11 article routes | Covered locally. Newest posts may still be unpublished on production until explicitly pushed. |
| Guidance | Present | `/personal-guidance` | Covered as **Personal Guidance**. Label differs from bare “Guidance”. |
| Academy | Missing | — | No Academy overview, curriculum, or member-learning portal. |
| Programs | Present | `/programs`, `/programs/life-reset-7`, `/programs/life-reset-one-day`, `/programs/inner-balance-transformation` | Covered. All three programs state registration is closed. |
| Membership | Missing | `/community` explicitly says pathways are **not membership tiers**; Terms draft says pages do not create membership | No membership join/login/billing area. Community/Global Network describe future collaboration, not paid membership. |
| Legal | Partial | `/privacy-policy`, `/terms-of-use`, `/wellness-disclaimer` | Three legal pages exist and are linked in the footer, but each remains a **draft pending owner and legal approval**. |

## Extra pages not in the target list

These public URLs exist beyond the named targets:

| URL | Role |
|---|---|
| `/` | Homepage |
| `/human-transformation` | Parent framework page |
| `/research` | Research & evidence |
| `/experiences` | Experiences hub |
| `/experiences/stories` | Published Google reviews |
| `/experiences/retreats` | Retreat approach |
| `/community` | Community philosophy |
| `/community/global-network` | Global network vision |
| `/about` | Mission / vision |
| `/about/founder` | Founder |
| `/contact` | Enquiry form |

## Summary of largest gaps

1. **Academy** and **Membership** — no routes; site language avoids inventing membership products.
2. **Yoga / Meditation / Ayurveda** — content themes only; no dedicated section pages.
3. **Life Reset Check-in** — not built; only closed Life Reset program pages exist.
4. **Guided Practices** — route exists; library content still incomplete by design.
5. **Legal** — pages exist but remain drafts, not approved policies.

## Suggested next decisions (documentation only)

- Whether “Life Reset Check-in” is a new URL or a section on an existing program page (new URL would need a deliberate add; renaming an existing URL needs a 301 plan).
- Whether Yoga / Meditation / Ayurveda become Knowledge child pages, Guided Practices filters, or stay as topic chips.
- Whether Academy / Membership should show **Coming Soon / Enquiry / Notify Me** until products are real.
- When draft Legal pages are ready for owner/legal approval (do not invent entity, retention, or governing law).
