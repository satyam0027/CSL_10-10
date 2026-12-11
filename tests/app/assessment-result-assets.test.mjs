"use strict";

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyLocalRewrites } from "../../scripts/dev-server.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const ASSET_ATTRS = ["href", "src", "data-i18n-base"];

function extractAttrValues(html, attr) {
  const re = new RegExp("\\b" + attr + "\\s*=\\s*([\"'])([^\"']*)\\1", "gi");
  const out = [];
  let m;
  while ((m = re.exec(html))) {
    out.push(m[2]);
  }
  return out;
}

function isExempt(value) {
  if (!value || value === "#") return true;
  if (value.startsWith("#")) return true; // in-page anchors
  if (value.startsWith("mailto:") || value.startsWith("tel:")) return true;
  if (value.startsWith("data:")) return true;
  return false;
}

function assertAbsoluteAssetRefs(html, label) {
  const bad = [];
  ASSET_ATTRS.forEach(function (attr) {
    extractAttrValues(html, attr).forEach(function (value) {
      if (isExempt(value)) return;
      if (value.startsWith("/") || value.startsWith("http://") || value.startsWith("https://")) {
        return;
      }
      bad.push(attr + "=" + value);
    });
  });
  assert.deepEqual(bad, [], label + " has relative asset/nav paths: " + bad.join(", "));
}

test("result page HTML uses only root-absolute or http(s) asset paths", () => {
  const file = path.join(root, "app", "assessment", "result", "index.html");
  const html = fs.readFileSync(file, "utf8");
  assertAbsoluteAssetRefs(html, "assessment/result");

  // Sanity: known assets are present at absolute locations used by the page
  assert.match(html, /href="\/assets\/css\/tokens\.css"/);
  assert.match(html, /href="\/app\/css\/app\.css"/);
  assert.match(html, /src="\/assets\/app\/icon-192\.png"/);
  assert.match(html, /src="\/js\/auth-api\.js"/);
  assert.match(html, /src="\/js\/checkin-result\.js"/);
  assert.match(html, /src="\/app\/js\/app\.js"/);
  assert.match(html, /data-i18n-base="\/app\/i18n\/"/);
});

test("assessment flow page also uses absolute asset paths", () => {
  const file = path.join(root, "app", "assessment", "index.html");
  const html = fs.readFileSync(file, "utf8");
  assertAbsoluteAssetRefs(html, "assessment");
  assert.match(html, /src="\/js\/checkin-flow\.js"/);
});

test("pretty result URL rewrite still points at the same absolute-path HTML", () => {
  const id = "00959929-9b47-469d-b873-4197eddaaa11";
  assert.equal(
    applyLocalRewrites("/app/assessment/result/" + id + "/"),
    "/app/assessment/result/"
  );
  assert.equal(
    applyLocalRewrites("/app/assessment/result/" + id),
    "/app/assessment/result/"
  );
  const file = path.join(root, "app", "assessment", "result", "index.html");
  assert.ok(fs.existsSync(file));
  assertAbsoluteAssetRefs(fs.readFileSync(file, "utf8"), "rewritten result");
});
