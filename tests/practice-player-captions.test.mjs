"use strict";

/**
 * Captions are fetched with the device-aware helper, attached as a blob URL,
 * and a caption failure must not stop playback.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test, before, after, beforeEach, afterEach } from "node:test";

const require = createRequire(import.meta.url);

const originalDocument = globalThis.document;
const originalWindow = globalThis.window;
const originalLocalStorage = globalThis.localStorage;

globalThis.document = {
  readyState: "loading",
  cookie: "",
  addEventListener() {},
  querySelector() {
    return null;
  },
  querySelectorAll() {
    return [];
  }
};

const player = require("../js/practice-player.js");

function memoryStorage() {
  const map = new Map();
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
    clear() {
      map.clear();
    }
  };
}

function makeEl(opts) {
  const options = opts || {};
  const listeners = {};
  const attrs = Object.assign({}, options.attrs || {});
  const el = {
    tagName: options.tagName || "DIV",
    hidden: !!options.hidden,
    paused: true,
    ended: false,
    currentTime: 0,
    duration: 90,
    playbackRate: 1,
    preload: "none",
    controls: false,
    src: "",
    textContent: "",
    value: options.value || "",
    innerHTML: "",
    default: false,
    srclang: options.srclang || "",
    label: options.label || "",
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    dispatch(type) {
      (listeners[type] || []).forEach((fn) => fn({}));
    },
    click() {
      this.dispatch("click");
    },
    setAttribute(name, value) {
      attrs[name] = String(value);
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
    },
    removeAttribute(name) {
      delete attrs[name];
      if (name === "src") this.src = "";
    },
    pause() {
      this.paused = true;
    },
    play() {
      this.paused = false;
      return Promise.resolve();
    },
    load() {},
    querySelector(sel) {
      return this._map && this._map[sel] ? this._map[sel] : null;
    },
    querySelectorAll() {
      return [];
    }
  };
  return el;
}

function waitFor(predicate, timeoutMs) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      try {
        if (predicate()) return resolve();
      } catch (err) {
        return reject(err);
      }
      if (Date.now() - started > (timeoutMs || 1000)) {
        return reject(new Error("timed out waiting for player"));
      }
      setTimeout(tick, 10);
    };
    tick();
  });
}

describe("practice player captions blob", () => {
  const created = [];
  const revoked = [];
  let originalCreate;
  let originalRevoke;
  let nodes;
  let captionsMode;

  before(() => {
    originalCreate = URL.createObjectURL;
    originalRevoke = URL.revokeObjectURL;
  });

  after(() => {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    globalThis.document = originalDocument;
    globalThis.window = originalWindow;
    globalThis.localStorage = originalLocalStorage;
  });

  beforeEach(() => {
    created.length = 0;
    revoked.length = 0;
    captionsMode = "ok";
    URL.createObjectURL = function (blob) {
      const url = originalCreate.call(URL, blob);
      created.push({ url: url, type: blob && blob.type });
      return url;
    };
    URL.revokeObjectURL = function (url) {
      revoked.push(String(url));
      return originalRevoke.call(URL, url);
    };

    const page = makeEl();
    const audio = makeEl({ tagName: "AUDIO" });
    const video = makeEl({ tagName: "VIDEO", hidden: true });
    const videoStage = makeEl({ hidden: true });
    const track = makeEl({ tagName: "TRACK", srclang: "hi", label: "Hindi" });
    const note = makeEl({ tagName: "P", hidden: true });
    const playBtn = makeEl({ tagName: "BUTTON" });
    const statusEl = makeEl({ tagName: "P" });
    const errorEl = makeEl({ tagName: "P", hidden: true });
    const retryBtn = makeEl({ tagName: "BUTTON", hidden: true });
    nodes = {
      page,
      audio,
      video,
      videoStage,
      track,
      note,
      playBtn,
      statusEl,
      errorEl,
      retryBtn
    };
    page._map = {
      "[data-player-title]": makeEl(),
      "[data-player-category]": makeEl(),
      "[data-player-duration]": makeEl(),
      "[data-player-preparation]": makeEl(),
      "[data-player-precautions]": makeEl(),
      "[data-player-status]": statusEl,
      "[data-player-error]": errorEl,
      "[data-player-retry]": retryBtn,
      "[data-player-play]": playBtn,
      "[data-player-back]": makeEl({ tagName: "BUTTON" }),
      "[data-player-forward]": makeEl({ tagName: "BUTTON" }),
      "[data-player-seek]": makeEl({ tagName: "INPUT", value: "0" }),
      "[data-player-elapsed]": makeEl(),
      "[data-player-remaining]": makeEl(),
      "[data-player-resume]": makeEl({ tagName: "BUTTON", hidden: true }),
      "[data-player-start]": makeEl({ tagName: "BUTTON" }),
      "[data-player-sleep]": makeEl({ tagName: "SELECT", value: "off" }),
      "[data-player-speed]": makeEl({ tagName: "SELECT", value: "1" }),
      "[data-player-favourite]": makeEl({ tagName: "BUTTON" }),
      "[data-player-audio]": audio,
      "[data-player-video]": video,
      "[data-player-video-stage]": videoStage,
      "[data-player-captions]": track,
      "[data-player-captions-note]": note
    };

    const windowListeners = {};
    const fakeWindow = {
      location: { search: "?slug=published-video", origin: "https://example.test", replace() {} },
      addEventListener(type, fn) {
        if (!windowListeners[type]) windowListeners[type] = [];
        windowListeners[type].push(fn);
      },
      dispatch(type) {
        (windowListeners[type] || []).forEach((fn) => fn({}));
      },
      setInterval() {
        return 1;
      },
      clearInterval() {},
      CSLAuthApi: {
        ensureCsrf: async () => "csrf-test",
        getMe: async () => ({ ok: true, data: { signed_in: true } }),
        memberPracticePlayGet: async () => ({
          ok: true,
          status: 200,
          data: {
            ok: true,
            slug: "published-video",
            title: "Published Video",
            category: "Move",
            language: "en",
            duration_seconds: 90,
            play_url: "https://example.test/watch/1",
            media_kind: "video",
            captions_url: "/api/member/practice-play?slug=published-video&captions=1",
            resume_position_seconds: 0,
            completion_percent: 90,
            saved: false
          }
        }),
        memberPracticePlayPost: async () => ({
          ok: true,
          status: 200,
          data: {
            ok: true,
            slug: "published-video",
            title: "Published Video",
            language: "en",
            duration_seconds: 90,
            play_url: "https://example.test/watch/2",
            media_kind: "video",
            captions_url: "/api/member/practice-play?slug=published-video&captions=1",
            completion_percent: 90
          }
        }),
        memberPracticeCaptionsGet: async () => {
          if (captionsMode === "fail") {
            return { ok: false, status: 401, text: "" };
          }
          return { ok: true, status: 200, text: "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHi\n" };
        }
      }
    };
    fakeWindow.window = fakeWindow;
    globalThis.window = fakeWindow;
    globalThis.localStorage = memoryStorage();
    globalThis.document = {
      readyState: "complete",
      cookie: "",
      visibilityState: "visible",
      addEventListener() {},
      querySelector(sel) {
        return sel === "[data-practice-player]" ? page : null;
      },
      querySelectorAll(sel) {
        if (sel === "audio, video") return [audio, video];
        return [];
      }
    };
  });

  afterEach(() => {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  });

  test("captions use a blob URL, follow practice language, and revoke on refresh and unload", async () => {
    player.boot();
    await waitFor(() => /Ready when you are/.test(nodes.statusEl.textContent));
    await waitFor(() => created.length === 1);
    assert.equal(created[0].type, "text/vtt");
    assert.equal(nodes.track.src, created[0].url);
    assert.match(nodes.track.src, /^blob:/);
    assert.equal(nodes.track.srclang, "en");
    assert.equal(nodes.track.label, "English");
    assert.equal(nodes.note.hidden, true);

    nodes.playBtn.click();
    await waitFor(() => nodes.video.paused === false);

    nodes.retryBtn.hidden = false;
    nodes.retryBtn.click();
    await waitFor(() => created.length === 2);
    assert.equal(revoked.indexOf(created[0].url) !== -1, true);
    assert.equal(nodes.track.src, created[1].url);
    assert.equal(nodes.video.paused, false);

    globalThis.window.dispatch("pagehide");
    assert.equal(revoked.indexOf(created[1].url) !== -1, true);
  });

  test("caption failure keeps playback going and shows a note", async () => {
    captionsMode = "fail";
    player.boot();
    await waitFor(() => /Ready when you are/.test(nodes.statusEl.textContent));
    await waitFor(() => nodes.note.hidden === false);
    assert.equal(nodes.note.textContent, "Captions could not load");
    assert.equal(created.length, 0);
    assert.equal(nodes.errorEl.hidden, true);

    nodes.playBtn.click();
    await waitFor(() => nodes.video.paused === false);
    assert.equal(nodes.video.paused, false);
    assert.equal(nodes.note.textContent, "Captions could not load");
  });
});
