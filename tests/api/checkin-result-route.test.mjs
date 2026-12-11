"use strict";

import test from "node:test";
import assert from "node:assert/strict";
import { applyLocalRewrites } from "../../scripts/dev-server.mjs";

test("npm run dev rewrites /app/assessment/result/:id like vercel.json", () => {
  const id = "00959929-9b47-469d-b873-4197eddaaa11";
  assert.equal(
    applyLocalRewrites("/app/assessment/result/" + id + "/"),
    "/app/assessment/result/"
  );
  assert.equal(
    applyLocalRewrites("/app/assessment/result/" + id),
    "/app/assessment/result/"
  );
  assert.equal(applyLocalRewrites("/app/assessment/"), "/app/assessment/");
  assert.equal(
    applyLocalRewrites("/app/assessment/result/"),
    "/app/assessment/result/"
  );
});
