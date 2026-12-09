"use strict";

const crypto = require("crypto");

function normalizeEmail(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .slice(0, 200);
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 200;
}

function hmacHex(secret, value) {
  return crypto.createHmac("sha256", secret).update(String(value)).digest("hex");
}

function hashDestination(pepper, channel, valueNormalized) {
  return hmacHex(pepper, "dest:" + channel + ":" + valueNormalized);
}

function hashIp(pepper, ip) {
  return hmacHex(pepper, "ip:" + String(ip || "unknown"));
}

function hashSessionToken(pepper, token) {
  return hmacHex(pepper, "session:" + token);
}

function hashOtp(pepper, code, challengeSalt) {
  return crypto
    .scryptSync(String(code), "otp:" + pepper + ":" + challengeSalt, 32)
    .toString("hex");
}

function packOtpHash(salt, digest) {
  return "v1$" + salt + "$" + digest;
}

function unpackOtpHash(packed) {
  const parts = String(packed || "").split("$");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  return { salt: parts[1], digest: parts[2] };
}

function createOtpHash(pepper, code) {
  const salt = crypto.randomBytes(16).toString("hex");
  return packOtpHash(salt, hashOtp(pepper, code, salt));
}

function verifyOtpHash(pepper, code, packed) {
  const parsed = unpackOtpHash(packed);
  if (!parsed) return false;
  const actual = hashOtp(pepper, code, parsed.salt);
  const a = Buffer.from(actual, "utf8");
  const b = Buffer.from(parsed.digest, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function randomDigits(length) {
  const n = Math.max(1, Number(length) || 6);
  let out = "";
  while (out.length < n) {
    const byte = crypto.randomBytes(1)[0] % 10;
    out += String(byte);
  }
  return out;
}

function randomToken(bytes) {
  return crypto.randomBytes(bytes || 32).toString("base64url");
}

module.exports = {
  normalizeEmail,
  isValidEmail,
  hashDestination,
  hashIp,
  hashSessionToken,
  createOtpHash,
  verifyOtpHash,
  randomDigits,
  randomToken,
  hmacHex
};
