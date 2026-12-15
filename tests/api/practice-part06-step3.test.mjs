"use strict";

/**
 * Part 6 Step 3 — ten public guided practices as DB drafts.
 * Does not apply migrations or touch a real database.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const catalog = require("../../js/content-catalog.js");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const migrationPath = path.join(
  root,
  "supabase/migrations/20261215150000_part06_seed_ten_guided_practices.sql"
);

function readMigration() {
  assert.ok(fs.existsSync(migrationPath), "Step 3 migration SQL must exist");
  return fs.readFileSync(migrationPath, "utf8");
}

/** Parse dollar-quoted or simple-quoted string after a slug marker. */
function extractRowBlock(sql, slug) {
  const marker = `$p$${slug}$p$`;
  const idx = sql.indexOf(marker);
  assert.ok(idx >= 0, "missing slug in SQL: " + slug);
  // Value tuple starts at the opening "(" before the slug dollar quote.
  const start = sql.lastIndexOf("(", idx);
  assert.ok(start >= 0, "row start for " + slug);
  let depth = 0;
  let end = -1;
  for (let i = start; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  assert.ok(end > start, "row end for " + slug);
  return sql.slice(start, end + 1);
}

function dollarFields(block) {
  return [...block.matchAll(/\$p\$([\s\S]*?)\$p\$/g)].map((m) => m[1]);
}

function durationSecondsFromBlock(block) {
  // After title + summary dollar quotes: ", <seconds>,"
  const m = block.match(
    /\$p\$[\s\S]*?\$p\$,\s*\n\s*\$p\$[\s\S]*?\$p\$,\s*\n\s*(\d+)\s*,/
  );
  assert.ok(m, "duration_seconds not found in row");
  return Number(m[1]);
}

test("Step 3 SQL exists and never creates practice_media", () => {
  const sql = readMigration();
  const codeOnly = sql
    .split("\n")
    .filter((line) => !/^\s*--/.test(line))
    .join("\n");
  assert.match(codeOnly, /INSERT INTO public\.practices/i);
  assert.doesNotMatch(codeOnly, /INSERT\s+INTO\s+public\.practice_media/i);
  assert.doesNotMatch(codeOnly, /\bpractice_media\b/i);
  assert.match(sql, /publication_status/i);
  assert.match(sql, /language = 'hi'/i);
  assert.match(sql, /Confirm language with the client/i);
  assert.match(sql, /audio will need a free login/i);
  assert.match(sql, /ON CONFLICT \(slug\) DO NOTHING/i);
  assert.doesNotMatch(sql, /DO UPDATE/i);
  assert.match(sql, /only create missing practices/i);
  assert.match(sql, /Never change/i);
  assert.match(sql, /unpublish or overwrite/i);
});

test("every content-catalog practice slug is a draft row with matching title and duration", () => {
  const sql = readMigration();
  const practices = catalog.PRACTICES;
  assert.equal(practices.length, 10);

  for (const practice of practices) {
    assert.equal(practice.published, false, practice.slug + " stays unpublished in catalog");
    const block = extractRowBlock(sql, practice.slug);
    const fields = dollarFields(block);
    // slug, title, summary, category, preparation, precautions
    assert.equal(fields[0], practice.slug);
    assert.equal(fields[1], practice.title, practice.slug + " title");
    assert.equal(fields[3], practice.category, practice.slug + " category");
    assert.equal(
      durationSecondsFromBlock(block),
      practice.minutes * 60,
      practice.slug + " duration_seconds"
    );

    assert.match(block, /'draft'/);
    assert.match(block, /\bfalse\b/);
    assert.match(block, /\bNULL\b/);
    assert.match(block, /'free_member'/);
    assert.match(block, /'beginner'/);
    assert.match(block, /'hi'/);
    assert.match(fields[4], /^\[REVIEW NEEDED\]/);
    assert.match(fields[5], /^\[REVIEW NEEDED\]/);
  }

  // Inserts are drafts only; conflict path must not overwrite.
  assert.match(sql, /'draft'/);
  assert.match(sql, /ON CONFLICT \(slug\) DO NOTHING/i);
  assert.doesNotMatch(sql, /DO UPDATE/i);
});

test("catalog remains the public Coming Soon source (published false)", () => {
  for (const practice of catalog.PRACTICES) {
    assert.equal(practice.published, false);
    assert.equal(practice.verified, false);
    assert.equal(practice.media_url, null);
  }
});
