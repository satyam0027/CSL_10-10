"use strict";

const crypto = require("crypto");

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function encodeBase32(buffer) {
  let bits = 0;
  let value = 0;
  let output = "";
  for (let i = 0; i < buffer.length; i += 1) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(input) {
  const str = String(input || "")
    .toUpperCase()
    .replace(/=+$/g, "")
    .replace(/\s+/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (let i = 0; i < str.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(str.charAt(i));
    if (idx === -1) throw new Error("invalid_base32");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function generateSecret(bytes) {
  return encodeBase32(crypto.randomBytes(bytes || 20));
}

function hotp(secretBase32, counter) {
  const key = decodeBase32(secretBase32);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter & 0xffffffff, 4);
  const hmac = crypto.createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1000000).padStart(6, "0");
}

function totp(secretBase32, atMs, stepSeconds) {
  const step = stepSeconds || 30;
  const counter = Math.floor((atMs || Date.now()) / 1000 / step);
  return hotp(secretBase32, counter);
}

function verifyTotp(secretBase32, code, opts) {
  const options = opts || {};
  const window = options.window == null ? 1 : Number(options.window);
  const step = options.stepSeconds || 30;
  const now = options.now || Date.now();
  const expected = String(code || "").trim();
  if (!/^\d{6}$/.test(expected)) return false;
  for (let w = -window; w <= window; w += 1) {
    const counter = Math.floor(now / 1000 / step) + w;
    if (hotp(secretBase32, counter) === expected) return true;
  }
  return false;
}

function otpauthUrl(secretBase32, accountName, issuer) {
  const label = encodeURIComponent(issuer + ":" + accountName);
  const iss = encodeURIComponent(issuer || "CureSoulLife");
  return (
    "otpauth://totp/" +
    label +
    "?secret=" +
    secretBase32 +
    "&issuer=" +
    iss +
    "&algorithm=SHA1&digits=6&period=30"
  );
}

/** Encrypt secret at rest with SESSION_SECRET-derived key (AES-256-GCM). */
function encryptSecret(sessionSecret, plainBase32) {
  const key = crypto.createHash("sha256").update(String(sessionSecret || "")).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(String(plainBase32), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return "v1:" + iv.toString("hex") + ":" + tag.toString("hex") + ":" + enc.toString("hex");
}

function decryptSecret(sessionSecret, packed) {
  const parts = String(packed || "").split(":");
  if (parts[0] !== "v1" || parts.length !== 4) throw new Error("invalid_secret_pack");
  const key = crypto.createHash("sha256").update(String(sessionSecret || "")).digest();
  const iv = Buffer.from(parts[1], "hex");
  const tag = Buffer.from(parts[2], "hex");
  const data = Buffer.from(parts[3], "hex");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

module.exports = {
  generateSecret,
  totp,
  verifyTotp,
  otpauthUrl,
  encryptSecret,
  decryptSecret,
  encodeBase32,
  decodeBase32
};
