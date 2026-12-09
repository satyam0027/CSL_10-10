"use strict";

const fs = require("fs");
const path = require("path");

/**
 * Load KEY=VALUE pairs from a file into process.env without logging values.
 * Does not overwrite variables already set in the environment.
 */
function loadEnvFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return false;
  const text = fs.readFileSync(filePath, "utf8");
  text.split(/\r?\n/).forEach(function (line) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.charAt(0) === "#") return;
    const eq = trimmed.indexOf("=");
    if (eq < 1) return;
    const key = trimmed.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return;
    if (Object.prototype.hasOwnProperty.call(process.env, key) && process.env[key] !== "") {
      return;
    }
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.charAt(0) === '"' && value.charAt(value.length - 1) === '"') ||
      (value.charAt(0) === "'" && value.charAt(value.length - 1) === "'")
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  });
  return true;
}

/** Load .env.local then .env from project root (server/scripts only). */
function loadProjectEnv(fromDir) {
  const root = fromDir || path.resolve(__dirname, "../..");
  loadEnvFile(path.join(root, ".env.local"));
  loadEnvFile(path.join(root, ".env"));
}

module.exports = { loadEnvFile, loadProjectEnv };
