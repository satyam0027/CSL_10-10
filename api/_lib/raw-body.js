"use strict";

/**
 * Read the RAW request body for Razorpay HMAC verification.
 *
 * Vercel (Pages API): set `config.api.bodyParser = false` on the route, then
 * this helper drains `req` as a stream into a Buffer/string. Do not use
 * `req.body` for signature checks — Vercel’s JSON parser would alter bytes.
 *
 * Local `scripts/dev-server.mjs`: attaches `req.rawBody` (utf8 string) before
 * JSON parse; this helper prefers that when present.
 */

const DEFAULT_LIMIT = 256000;

function readRawBody(req, options) {
  const limit = (options && options.limit) || DEFAULT_LIMIT;

  if (typeof req.rawBody === "string") {
    if (Buffer.byteLength(req.rawBody, "utf8") > limit) {
      const err = new Error("body_too_large");
      err.code = "body_too_large";
      return Promise.reject(err);
    }
    return Promise.resolve(req.rawBody);
  }

  if (Buffer.isBuffer(req.rawBody)) {
    if (req.rawBody.length > limit) {
      const err = new Error("body_too_large");
      err.code = "body_too_large";
      return Promise.reject(err);
    }
    return Promise.resolve(req.rawBody.toString("utf8"));
  }

  // Already buffered by some hosts as string/buffer on req.body (avoid for HMAC).
  if (typeof req.body === "string") {
    if (Buffer.byteLength(req.body, "utf8") > limit) {
      const err = new Error("body_too_large");
      err.code = "body_too_large";
      return Promise.reject(err);
    }
    return Promise.resolve(req.body);
  }

  return new Promise(function (resolve, reject) {
    const chunks = [];
    let size = 0;
    let settled = false;

    function fail(err) {
      if (settled) return;
      settled = true;
      reject(err);
    }

    function done() {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    }

    req.on("data", function (chunk) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      if (size > limit) {
        fail(Object.assign(new Error("body_too_large"), { code: "body_too_large" }));
        try {
          req.destroy();
        } catch (_e) {
          /* ignore */
        }
        return;
      }
      chunks.push(buf);
    });
    req.on("end", done);
    req.on("error", fail);
  });
}

module.exports = {
  DEFAULT_LIMIT,
  readRawBody
};
