# Part 02 test results — `/app/` member shell

**Date:** 8 December 2026  
**Method:** Local lab audit on Windows with Google Chrome (headless Puppeteer), static server from the repo root. Script: `scripts/audit-part02.mjs`. Raw data: `docs/part-02-audit-raw.json`. Keyboard Tab samples: `docs/part-02-keyboard-sample.json`.  
**Scope tested:** All 15 `/app/` HTML routes listed below.  
**Not in this pass:** Public marketing pages outside `/app/`, real devices, field CrUX, authenticated flows, live audio/video playback.

**Rule used for pass/fail:** A check is marked **Pass** only if it was executed in this lab run and met the criterion. Anything not measured is **Not tested**. Failures are listed explicitly.

---

## Pages tested

| Route |
| --- |
| `/app/` |
| `/app/practices/` |
| `/app/learn/` |
| `/app/assessment/` |
| `/app/experts/` |
| `/app/academy/` |
| `/app/mentorship/` |
| `/app/programs/` |
| `/app/membership/` |
| `/app/progress/` |
| `/app/payments/` |
| `/app/account/` |
| `/app/login/` |
| `/app/register/` |
| `/app/offline.html` |

**Viewports tested (CSS px width):** 320, 360, 390, 430, 768, 1024, 1280, 1440 (each page × each width).

---

## Summary

| Area | Result |
| --- | --- |
| Horizontal overflow (all pages × all widths) | **Pass** |
| Lab LCP ≤ 2.5 s (localhost) | **Pass** (lab only; not field) |
| Lab CLS ≤ 0.1 | **Pass** |
| INP ≤ 200 ms | **Not tested** |
| WCAG 2.2 AA text contrast (sampled) | **Fail** (`.app-note` sage on ivory/white) |
| Keyboard / focus (sampled Tab walks) | **Pass with notes** |
| Touch targets ≥ 44×44 (project token) | **Fail** |
| WCAG 2.5.8 target size ≥ 24×24 (sampled) | **Fail** (some controls &lt; 24px) |
| `prefers-reduced-motion` | **Pass** (splash/sidebar transition `0s` under reduce) |
| Transcripts / captions | **Needs noted** (no live media yet) |

---

## Core Web Vitals

Targets: LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1.

### LCP (lab)

**Tested:** Yes — Largest Contentful Paint via PerformanceObserver after load on each page at 390×720 (plus full viewport matrix for layout; LCP recorded per page in raw JSON).

| Page | Lab LCP (ms) | vs 2.5 s |
| --- | ---: | --- |
| `/app/` | 36 | Pass |
| `/app/practices/` | 44 | Pass |
| `/app/learn/` | 48 | Pass |
| `/app/assessment/` | 40 | Pass |
| `/app/experts/` | 36 | Pass |
| `/app/academy/` | 36 | Pass |
| `/app/mentorship/` | 36 | Pass |
| `/app/programs/` | 44 | Pass |
| `/app/membership/` | 32 | Pass |
| `/app/progress/` | 48 | Pass |
| `/app/payments/` | 36 | Pass |
| `/app/account/` | 44 | Pass |
| `/app/login/` | 32 | Pass |
| `/app/register/` | 32 | Pass |
| `/app/offline.html` | 48 | Pass |

**Caveat:** Localhost, empty cache warm enough for static files, no network RTT, no production CDN. **Field LCP is not tested.**

### CLS (lab)

**Tested:** Yes — Layout Instability API, buffered entries ~1 s after load.

| Page | Lab CLS | vs 0.1 |
| --- | ---: | --- |
| `/app/` | 0.002 | Pass |
| `/app/practices/` | 0.006 | Pass |
| `/app/learn/` | 0.003 | Pass |
| `/app/assessment/` | 0.007 | Pass |
| `/app/experts/` | 0.008 | Pass |
| `/app/academy/` | 0.004 | Pass |
| `/app/mentorship/` | 0.009 | Pass |
| `/app/programs/` | 0.024 | Pass |
| `/app/membership/` | 0.002 | Pass |
| `/app/progress/` | 0.027 | Pass |
| `/app/payments/` | 0.003 | Pass |
| `/app/account/` | 0.042 | Pass |
| `/app/login/` | 0.005 | Pass |
| `/app/register/` | 0.008 | Pass |
| `/app/offline.html` | 0.004 | Pass |

Highest observed: **0.042** on `/app/account/` (still under 0.1). Splash was removed in layout checks to avoid counting install-splash removal as user-facing shift in overflow tests; CLS above includes normal load behaviour in the LCP/CLS wait window.

### INP

**Not tested.** No interaction latency samples (click/key → next paint) were collected. Do not treat INP as passed.

---

## Responsive layout (overflow)

**Tested:** Yes — `documentElement.scrollWidth` vs `clientWidth` and element `getBoundingClientRect()` past the viewport edge, every page × every width.

| Check | Result |
| --- | --- |
| No horizontal page scroll at 320–1440 | **Pass** (0 overflow failures) |

---

## WCAG 2.2 AA — contrast (sampled)

**Tested:** Yes — computed colour vs nearest opaque background for selectors: `h1`, `.app-lede`, `.app-note`, `.app-btn`, `.app-side-link`, `.app-tab`, `.app-pill`, `.app-fee`, `.aplay-title`, `a.app-text-link` when present.

### Pass (examples observed)

| Sample | Approx. ratio | Criterion |
| --- | ---: | --- |
| `h1` charcoal on ivory | 13.5:1 | ≥ 4.5 |
| `.app-lede` | 5.6:1 | ≥ 4.5 |
| `.app-btn` forest on white/dark as applicable | ≥ 4.5 | Pass |
| `.app-tab` / `.app-side-link` (where sampled) | ≥ 4.5 | Pass |
| `.aplay-title` | ~15:1 | Pass |

### Fail

| Sample | Ratio | Need | Notes |
| --- | ---: | ---: | --- |
| `.app-note` (`color: var(--app-sage)` / `#789587`) on ivory `#F7F3E8` | **2.94:1** | 4.5:1 | Failed on multiple pages/widths |
| `.app-note` on white card surfaces | **3.26:1** | 4.5:1 | e.g. `/app/progress/` |

**Cause:** `.app-note` uses sage accent (`--app-sage`) instead of muted text (`--app-muted` / `#53655B`). Sage is a decorative token, not body/secondary text.

**Not tested:** Full-page axe/WAVE sweep of every text node; gold-on-deep-green splash wordmark contrast as large text; chart/icon-only colour meaning beyond sampled UI chrome.

---

## Keyboard use and focus

**Tested:** Yes — automated Tab sequences on `/app/` at 390px and 1280px after removing splash/suggestion.

### Pass

| Check | Evidence |
| --- | --- |
| Skip link is first Tab stop | `Skip to content` (`.app-skip`) first at 390 and 1280 |
| Skip / many controls show focus outline | `outline: auto 1px` on skip, brand, language, buttons, cards, summaries |
| Desktop sidebar links are in Tab order | Dashboard → … → My Account observed at 1280 |
| Mobile chrome reachable | Brand, language, Sign in, Profile before main CTAs at 390 |
| `:focus-visible` rules present in CSS | 4 rules matched in stylesheets on each page |

### Notes / risks (not marked Pass as “complete keyboard coverage”)

| Issue | Detail |
| --- | --- |
| Custom focus styles | `.app-side-link:focus-visible`, `.app-text-link:focus-visible`, `.app-profile-chip:focus-visible`, `.app-icon-btn:focus-visible` set `outline: none` and rely on colour/underline/background. Underline/background are acceptable if clearly visible; sidebar colour-only change was **not** visually confirmed beyond computed style. |
| Disabled controls | Notifications control is `disabled` (correctly omitted from Tab). |
| Full matrix | Tab walks were **not** repeated on every route; only `/app/` sampled in depth. Other routes: focusable counts recorded in raw JSON only. |

**Not tested:** Screen reader announcements, focus trap in mobile sidebar open state, Escape-to-close with keyboard-only open sequence end-to-end on every breakpoint.

---

## Touch targets

**Project rule:** controls at least **44px** high (design tokens).  
**WCAG 2.2 AA 2.5.8:** minimum **24×24** CSS px (with exceptions).

**Tested:** Yes — bounding box (and CSS min sizes) for links/buttons/summary/inputs/selects/tabs on every page × width.

### Fail against 44×44 project token (recurring)

| Control | Typical measured size | Where |
| --- | --- | --- |
| Skip link | ~138×**36** | All pages |
| Language `<select>` | ~**38**×44 | Top bar |
| Notifications icon button | ~**36–37**×44 | Top bar (when present) |
| Profile chip (avatar-only mobile) | ~**40**×44 | Top bar |
| Collapsed sidebar brand | ~**28**×44 | ≥768 |
| Search input | width OK × **42** height | ≥768 |
| Player icon buttons | ~**40**×40 | `/app/practices/` |
| Offline “Return home” text link | ~85×**17** | `/app/offline.html` |
| Preference checkboxes | ~**18**×18 | `/app/account/` |
| Player seek `<input type="range">` | height ~**16** | `/app/practices/` preview |

### Fail against WCAG 2.5.8 24×24 (subset)

| Control | Size | Notes |
| --- | --- | --- |
| Preference checkboxes | 18×18 | Below 24px |
| Seek range (preview) | height 16 | Below 24px (disabled preview; still in DOM) |
| Offline text link height | 17 | Below 24px |

Controls that are ≥24 in both axes but &lt;44 are **Fail** for the project token and **not claimed as WCAG 2.5.8 failures**.

---

## Reduced motion

**Tested:** Yes — `emulateMediaFeatures({ prefers-reduced-motion: reduce })`, then read `transition-duration` on `.app-splash` and `.app-sidebar`.

| Check | Result |
| --- | --- |
| `.app-splash` transition under reduce | **Pass** (`0s`) |
| `.app-sidebar` transition under reduce | **Pass** (`0s` when sidebar present) |

**Not tested:** Every animated property sitewide; user perception of splash timing with motion allowed (implementation aims ~480 ms — short, but not a WCAG fail by itself).

---

## Transcripts and video captions

**Tested:** DOM scan for `audio`, `video`, `track`, and links whose text matches /transcript|caption/i.

| Page | Finding | Required when content ships |
| --- | --- | --- |
| `/app/practices/` | No `<audio>` / `<video>`; player **preview** UI only; **0** `<track>`; **0** transcript links | **Transcript** for each audio practice; **captions** (WebVTT or equivalent) for any video (e.g. Daily Yoga) |
| All other `/app/` routes in this pass | No media elements | If later embeds appear (expert intros, course trailers), add captions + transcript or equivalent text alternative |

**Status:** Not a WCAG failure today (no time-based media). Recorded as **gap for Part 03 / content publish**.

---

## Other observations (tested)

| Item | Result |
| --- | --- |
| `html[lang]` set (en by default; switcher present) | Observed `lang` on documents |
| Install suggestion / splash removed during overflow checks | Intentional for layout measurement |
| Public site pages | **Not tested** in this document |

---

## How to re-run

```bash
node scripts/audit-part02.mjs
node scripts/audit-keyboard-sample.mjs
```

Requires Chrome or Edge on the machine (`puppeteer-core` under `_preview/node_modules`).

---

## Verdict for Part 02 sign-off

**Not ready to claim full WCAG 2.2 AA or project a11y compliance.**  
Blockers found in this lab pass:

1. **Contrast fail** on `.app-note` (sage on ivory/white).  
2. **Touch target fails** vs 44px token (and some vs 24px).  
3. **INP not tested.**  
4. **Captions/transcripts** still required before real practice media ships.

Layout overflow and lab LCP/CLS on `/app/` met their numeric targets under localhost conditions only.
