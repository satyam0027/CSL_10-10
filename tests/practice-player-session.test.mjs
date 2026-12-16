/**
 * Lock-screen controls, background sleep deadline, and the resume mini bar.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test, beforeEach, afterEach } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const player = require("../js/practice-player.js");
const miniBar = require("../js/practice-mini-bar.js");
const AuthApi = require("../js/auth-api.js");

function listVercelFunctions(dir, acc) {
  const out = acc || [];
  for (const name of fs.readdirSync(dir)) {
    if (name === "_lib" || name === "_routes") continue;
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) listVercelFunctions(full, out);
    else if (name.endsWith(".js")) out.push(path.relative(root, full).replace(/\\/g, "/"));
  }
  return out;
}

function memoryStore(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    key(index) {
      return Array.from(map.keys())[index] || null;
    },
    get length() {
      return map.size;
    },
    snapshot() {
      return Object.fromEntries(map.entries());
    }
  };
}

describe("sleep timer uses Date.now deadlines", () => {
  test("10 minutes is a Date.now deadline, not a guessed timeout", () => {
    const start = 1_700_000_000_000;
    const deadline = player.sleepDeadlineMs(10, start);
    assert.equal(deadline, start + 10 * 60 * 1000);
    assert.equal(player.sleepDeadlineReached(deadline, start + 10 * 60 * 1000 - 1), false);
    assert.equal(player.sleepDeadlineReached(deadline, start + 10 * 60 * 1000), true);
  });

  test("player source checks Date.now and does not sleep with setTimeout", () => {
    const src = fs.readFileSync(path.join(root, "js/practice-player.js"), "utf8");
    assert.match(src, /sleepDeadlineMs/);
    assert.match(src, /Date\.now\(\)/);
    assert.match(src, /sleepDeadlineReached\(sleepDeadline, Date\.now\(\)\)/);
    assert.doesNotMatch(src, /setTimeout\s*\(/);
    assert.match(src, /visibilitychange/);
    const vis = src.slice(src.indexOf("visibilitychange"));
    assert.doesNotMatch(vis.slice(0, 280), /audio\.pause/);
  });
});

describe("lock-screen media session", () => {
  test("seek helpers move by 15 seconds and stay in range", () => {
    assert.equal(player.seekBySeconds(20, -15, 100), 5);
    assert.equal(player.seekBySeconds(4, -15, 100), 0);
    assert.equal(player.seekBySeconds(90, 15, 100), 100);
  });

  test("artwork is the static app icon, never a signed media URL", () => {
    const art = player.mediaSessionArtwork("https://curesoullife.org");
    assert.equal(art[0].src, "https://curesoullife.org/assets/app/icon-192.png");
    assert.equal(art[1].src, "https://curesoullife.org/assets/app/icon-512.png");
    const src = fs.readFileSync(path.join(root, "js/practice-player.js"), "utf8");
    assert.match(src, /mediaSession/);
    assert.match(src, /artist: "CureSoulLife"/);
    assert.match(src, /setActionHandler/);
    assert.match(src, /setHandler\("play"/);
    assert.match(src, /setHandler\("pause"/);
    assert.match(src, /setHandler\("seekbackward"/);
    assert.match(src, /setHandler\("seekforward"/);
    assert.match(src, /setHandler\("seekto"/);
    assert.match(src, /seekBySeconds\(audio\.currentTime, -15/);
    assert.match(src, /seekBySeconds\(audio\.currentTime, 15/);
    assert.match(src, /setPositionState/);
    assert.match(src, /clearMediaSession/);
    assert.match(src, /"mediaSession" in navigator/);
    assert.doesNotMatch(src, /artwork:.*play_url/);
    assert.doesNotMatch(JSON.stringify(art), /token=|signature=|X-Amz-/i);
    assert.ok(fs.existsSync(path.join(root, "assets/app/icon-192.png")));
  });
});

describe("resume mini bar", () => {
  test("stores only slug and title, and builds a player link", () => {
    const store = memoryStore();
    const saved = miniBar.rememberLastPractice(
      "Test-Yoga-Nidra-Short",
      "  Yoga Nidra Short  ",
      store
    );
    assert.deepEqual(saved, { slug: "test-yoga-nidra-short", title: "Yoga Nidra Short" });
    const raw = JSON.parse(store.getItem(miniBar.STORAGE_KEY));
    assert.deepEqual(Object.keys(raw).sort(), ["slug", "title"]);
    assert.equal(
      miniBar.playerHref("test-yoga-nidra-short"),
      "/app/practices/player/?slug=test-yoga-nidra-short"
    );
    assert.equal(miniBar.playerHref("../login"), "");
    assert.equal(miniBar.rememberLastPractice("ok-slug", "", store), null);
    const longTitle = "T".repeat(150);
    const capped = miniBar.rememberLastPractice("ok-slug", longTitle, store);
    assert.equal(capped.title.length, 120);
  });

  test("stored title is written with textContent, never innerHTML", () => {
    const src = fs.readFileSync(path.join(root, "js/practice-mini-bar.js"), "utf8");
    assert.match(src, /title\.textContent = String\(last\.title \|\| ""\)/);
    assert.doesNotMatch(src, /title\.innerHTML/);
    assert.doesNotMatch(src, /innerHTML\s*=\s*last\.title/);
    assert.doesNotMatch(src, /innerHTML\s*=\s*.*title/);
  });

  test("invalid stored slug is rejected, bar data stays hidden, and storage is removed", () => {
    const store = memoryStore({
      [miniBar.STORAGE_KEY]: JSON.stringify({
        slug: "../login",
        title: "Yoga Nidra Short"
      })
    });
    assert.equal(miniBar.safePracticeSlug("../login"), "");
    assert.equal(miniBar.safePracticeSlug("Yoga_Nidra"), "");
    assert.equal(miniBar.safePracticeSlug("a".repeat(81)), "");
    assert.equal(miniBar.safePracticeSlug("test-yoga-nidra-short"), "test-yoga-nidra-short");
    assert.equal(miniBar.playerHref("../login"), "");
    assert.equal(
      miniBar.playerHref("test-yoga-nidra-short"),
      "/app/practices/player/?slug=" + encodeURIComponent("test-yoga-nidra-short")
    );
    assert.equal(miniBar.readLastPractice(store), null);
    assert.equal(store.getItem(miniBar.STORAGE_KEY), null);
    assert.equal(
      miniBar.shouldShowMiniBar({
        signedIn: true,
        pathname: "/app/index.html",
        store
      }),
      false
    );

    const src = fs.readFileSync(path.join(root, "js/practice-mini-bar.js"), "utf8");
    assert.match(src, /SLUG_MAX = 80/);
    assert.match(src, /SLUG_RE = \/\^\[a-z0-9\]/);
    assert.match(src, /slug\.length > SLUG_MAX/);
    assert.match(src, /encodeURIComponent\(safe\)/);
    assert.match(src, /clearLastPractice\(storage\)/);
  });

  test("shows only for a signed-in member away from login and the player page", () => {
    const last = { slug: "test-yoga-nidra-short", title: "Yoga Nidra Short" };
    assert.equal(
      miniBar.shouldShowMiniBar({
        signedIn: true,
        pathname: "/app/index.html",
        last
      }),
      true
    );
    assert.equal(
      miniBar.shouldShowMiniBar({
        signedIn: false,
        pathname: "/app/index.html",
        last
      }),
      false
    );
    assert.equal(miniBar.miniBarAllowed("/app/login/index.html"), false);
    assert.equal(miniBar.miniBarAllowed("/app/register/index.html"), false);
    assert.equal(miniBar.miniBarAllowed("/app/practices/player/"), false);
    assert.equal(
      miniBar.miniBarAllowed("/app/index.html", {
        getAttribute(name) {
          return name === "data-auth-page" ? "" : null;
        }
      }),
      false
    );
    assert.equal(miniBar.miniBarAllowed("/app/practices/index.html"), true);
  });

  test("sign-out clears the stored slug and title", () => {
    const local = memoryStore({
      [miniBar.STORAGE_KEY]: JSON.stringify({
        slug: "test-yoga-nidra-short",
        title: "Yoga Nidra Short"
      }),
      "csl-app-lang": "en"
    });
    const session = memoryStore({ csl_member_home: "1", csl_device_id: "d_test" });
    const originalLocal = globalThis.localStorage;
    const originalSession = globalThis.sessionStorage;
    globalThis.localStorage = local;
    globalThis.sessionStorage = session;
    try {
      AuthApi.clearMemberClientState();
      assert.equal(local.getItem(miniBar.STORAGE_KEY), null);
      assert.equal(local.getItem("csl-app-lang"), "en");
      assert.equal(session.getItem("csl_member_home"), null);
    } finally {
      globalThis.localStorage = originalLocal;
      globalThis.sessionStorage = originalSession;
    }
  });

  test("practices list has no preview dock, and mini bar never autoplays", () => {
    const practices = fs.readFileSync(path.join(root, "app/practices/index.html"), "utf8");
    const miniSrc = fs.readFileSync(path.join(root, "js/practice-mini-bar.js"), "utf8");
    const playerHtml = fs.readFileSync(path.join(root, "app/practices/player/index.html"), "utf8");
    const loginHtml = fs.readFileSync(path.join(root, "app/login/index.html"), "utf8");
    assert.doesNotMatch(practices, /data-app-player/);
    assert.doesNotMatch(practices, /has-player-slot/);
    assert.doesNotMatch(practices, /Player preview dock/);
    assert.doesNotMatch(miniSrc, /<audio/i);
    assert.doesNotMatch(miniSrc, /\.play\s*\(/);
    assert.doesNotMatch(miniSrc, /autoplay\s*=/);
    assert.match(miniSrc, /never autoplays/i);
    assert.match(playerHtml, /practice-mini-bar\.js/);
    assert.doesNotMatch(loginHtml, /data-practice-mini-bar/);
    assert.match(playerHtml, /preload="none"/);
    assert.doesNotMatch(playerHtml, /autoplay/);
  });

  test("no new API route or serverless function", () => {
    const functions = listVercelFunctions(path.join(root, "api"));
    assert.equal(functions.length, 9, functions.join(", "));
    const member = fs.readFileSync(path.join(root, "api/member/[...path].js"), "utf8");
    assert.doesNotMatch(member, /mini-bar|media-session|sleep-timer/);
  });
});
