# Attribution and analytics

## Acquisition (first-party)

`js/csl-analytics.js` captures UTM parameters and the first landing path in `sessionStorage` (no device fingerprinting for ads).

Known channels:

| Key | Label |
|---|---|
| `inner_wealth` | The Inner Wealth |
| `urban_sanyasi` | The Urban Sanyasi |
| `curesoullife_channel` | CureSoulLife channel |
| `sarvesh_mishra_show` | The Sarvesh Mishra Show |
| `google` | Google |
| `whatsapp` | WhatsApp |
| `referral` | Referral |

At successful **register** verify, the client sends `attribution` to `/api/auth/verify-code`. The server stores it in `signup_attribution` and keeps `users.registration_source = web_register`.

## Events

| Event | GA4 (if optional analytics on) | Database |
|---|---|---|
| `page_view` | Yes | — |
| `registration_start` | Yes | — |
| `verification_request` | Yes | — |
| `sign_up` | Yes | — |
| `login` | Yes | also first login row |
| `member_activation` | No | Yes (`activation`) |
| `returning_member` | No | Yes (`retention`) |
| `activity_*` / `retention_*` / `completion_*` / `renewal_*` | No | Yes |
| `purchase` | Reserved later | — |

Legacy labels `join_free`, `check_in`, `guidance_enquiry`, `notify_me` remain general allow-list aliases.

## Privacy rules

- Never send name, phone, email, OTP, answers, health data or notes to GA or `analytics_events.properties` (scrubbed + DB CHECKs).
- Assessment / consultation screens: no GTM, no session recording (`data-csl-no-third-party-analytics`).
- GTM consent defaults: `analytics_storage` denied until `optional_analytics`; **ad_storage / ad_user_data / ad_personalization always denied** (no health-interest audiences).
- Members toggle optional analytics in Account → Settings; that updates local consent + `gtag('consent','update')`.
