/**
 * Part 6 Step 3 — generate draft seed SQL for the ten public guided practices.
 * Source of truth for slug / title / duration / category: js/content-catalog.js
 *
 * Usage: node scripts/generate-ten-guided-practices-sql.mjs
 * Writes: supabase/migrations/20261215150000_part06_seed_ten_guided_practices.sql
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const catalog = require("../js/content-catalog.js");

const OUT = path.join(
  root,
  "supabase/migrations/20261215150000_part06_seed_ten_guided_practices.sql"
);

/** Sleep / Yoga Nidra family — driving / machinery note. */
const SLEEP_SLUGS = new Set([
  "yoga-nidra",
  "deep-sleep-meditation",
  "sleep-body-scan"
]);

/** Stop if uncomfortable. */
const STOP_IF_UNCOMFORTABLE = new Set([
  "emotional-release",
  "nervous-system-reset",
  "overthinking-reset",
  "inner-silence-meditation"
]);

const CARE_LINE =
  "This practice is not a replacement for medical or mental health care.";

function sqlDollar(text) {
  return `$p$${text}$p$`;
}

function preparationFor(slug, title) {
  const marker = "[REVIEW NEEDED]";
  if (SLEEP_SLUGS.has(slug)) {
    return `${marker} For ${title}: lie or sit somewhere quiet where you can rest for the full session. Use headphones if you like. Do not start this practice while driving or operating machinery.`;
  }
  if (slug === "progressive-muscle-relaxation") {
    return `${marker} For ${title}: sit or lie somewhere you can stay still and loosen each area of the body as guided. Wear loose clothing if you can.`;
  }
  if (slug === "grounding") {
    return `${marker} For ${title}: sit with both feet on the floor in a place where you feel steady. Keep the room light enough that you can open your eyes if you wish.`;
  }
  if (slug === "mental-clarity") {
    return `${marker} For ${title}: sit upright somewhere quiet with a few minutes free of interruptions. Keep a notebook nearby only if you already use one for notes after listening.`;
  }
  if (STOP_IF_UNCOMFORTABLE.has(slug)) {
    return `${marker} For ${title}: choose a quiet place where you can pause or stop the audio at any time. Sit or lie in a supported position.`;
  }
  return `${marker} For ${title}: find a quiet place and give yourself the full session time without rushing.`;
}

function precautionsFor(slug, title) {
  const marker = "[REVIEW NEEDED]";
  const parts = [`${marker} ${title}:`];
  if (SLEEP_SLUGS.has(slug)) {
    parts.push(
      "Do not listen while driving or operating machinery. Give yourself time to become fully alert before you move on."
    );
  }
  if (STOP_IF_UNCOMFORTABLE.has(slug)) {
    parts.push("Stop if you feel uncomfortable.");
  }
  parts.push(CARE_LINE);
  return parts.join(" ");
}

function buildRow(practice, sortOrder) {
  const durationSeconds = Number(practice.minutes) * 60;
  const preparation = preparationFor(practice.slug, practice.title);
  const precautions = precautionsFor(practice.slug, practice.title);
  const summary = `Guided practice: ${practice.title}. Category: ${practice.category}.`;
  const metadata = JSON.stringify({
    seed: "part06_step3",
    catalog_id: practice.id,
    catalog_category: practice.category,
    catalog_minutes: practice.minutes
  }).replace(/'/g, "''");

  return `  (
    ${sqlDollar(practice.slug)},
    ${sqlDollar(practice.title)},
    ${sqlDollar(summary)},
    ${durationSeconds},
    ${sqlDollar(practice.category)},
    'hi',
    'beginner',
    'free_member',
    'draft',
    false,
    NULL,
    ${sqlDollar(preparation)},
    ${sqlDollar(precautions)},
    ${sortOrder},
    '${metadata}'::jsonb,
    now(),
    now()
  )`;
}

const practices = catalog.PRACTICES;
if (!Array.isArray(practices) || practices.length !== 10) {
  throw new Error("Expected exactly 10 practices in js/content-catalog.js");
}

const values = practices.map((p, i) => buildRow(p, i + 1)).join(",\n");

const sql = `-- Part 06 Step 3: insert the ten public guided practices as drafts.
-- Slug, title, duration and category are generated from js/content-catalog.js
-- (scripts/generate-ten-guided-practices-sql.mjs). Do not hand-edit those four
-- fields here — regenerate from the catalog instead.
--
-- ON CONFLICT (slug) DO NOTHING: only create missing practices. Never change,
-- unpublish or overwrite an existing practice row.
--
-- language = 'hi' for all ten for now (Part 6 treats these as Hindi audio).
-- Confirm language with the client; it can be changed per practice from the
-- admin screen later.
--
-- access_level = 'free_member': the public page at /guided-practices/<slug>/
-- stays visible to everyone, but audio will need a free login.
--
-- Never published in this migration. No practice_media rows are created.

INSERT INTO public.practices (
  slug,
  title,
  summary,
  duration_seconds,
  category,
  language,
  difficulty,
  access_level,
  publication_status,
  is_published,
  publish_date,
  preparation,
  precautions,
  sort_order,
  metadata,
  created_at,
  updated_at
)
VALUES
${values}
ON CONFLICT (slug) DO NOTHING;

-- Guard: publish gate stays closed — this seed creates practice rows only,
-- never media rows for the ten guided practices.
`;

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, sql, "utf8");
console.log("Wrote", path.relative(root, OUT));
console.log("Practices:", practices.map((p) => p.slug).join(", "));
