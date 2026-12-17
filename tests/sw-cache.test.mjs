/**
 * Service worker cache stamp and /api exclusion.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import os from "node:os";
import {
  computeShellStamp,
  readShellPaths,
  resolvePrecacheFile
} from "../scripts/sw-cache-stamp.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const swPath = path.join(root, "app", "sw.js");

function loadWorker(swSource, fetchImpl) {
  const listeners = {};
  const stores = new Map();
  const ops = [];

  function requestUrl(request) {
    return typeof request === "string" ? request : request.url;
  }

  function openStore(name) {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  }

  const caches = {
    async open(name) {
      ops.push({ op: "open", name });
      const store = openStore(name);
      return {
        async addAll(urls) {
          ops.push({ op: "addAll", count: urls.length });
          for (const url of urls) {
            store.set(url, { ok: true, url, source: "precache", clone() { return this; } });
          }
        },
        async put(request, response) {
          ops.push({ op: "put", url: requestUrl(request) });
          store.set(requestUrl(request), response);
        },
        async match(request) {
          ops.push({ op: "cache.match", url: requestUrl(request) });
          return store.get(requestUrl(request));
        }
      };
    },
    async match(request) {
      ops.push({ op: "caches.match", url: requestUrl(request) });
      const url = requestUrl(request);
      for (const store of stores.values()) {
        if (store.has(url)) return store.get(url);
      }
      return undefined;
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name) {
      ops.push({ op: "delete", name });
      return stores.delete(name);
    }
  };

  const self = {
    location: { origin: "https://curesoullife.test" },
    skipped: false,
    claimed: false,
    skipWaiting() {
      self.skipped = true;
      return Promise.resolve();
    },
    clients: {
      claim() {
        self.claimed = true;
        return Promise.resolve();
      }
    },
    addEventListener(type, handler) {
      listeners[type] = handler;
    }
  };

  const context = {
    self,
    caches,
    fetch: fetchImpl,
    URL,
    Promise,
    Response: { error() { return { ok: false, type: "error" }; } },
    console
  };
  vm.createContext(context);
  vm.runInContext(swSource, context);
  return { listeners, caches, ops, stores, self };
}

async function dispatch(listeners, type, event) {
  const pending = [];
  const wrapped = Object.assign({}, event, {
    waitUntil(promise) {
      pending.push(Promise.resolve(promise));
    },
    respondWith(promise) {
      wrapped.responded = true;
      wrapped.responsePromise = Promise.resolve(promise);
      pending.push(wrapped.responsePromise);
    }
  });
  listeners[type](wrapped);
  await Promise.all(pending);
  return wrapped;
}

describe("service worker cache stamp", () => {
  test("CACHE_VERSION matches the hash of every precache file", () => {
    const source = fs.readFileSync(swPath, "utf8");
    const versionMatch = source.match(/const CACHE_VERSION = "([^"]+)";/);
    assert.ok(versionMatch, "CACHE_VERSION is missing");
    const expected = computeShellStamp(root, source);
    assert.equal(
      versionMatch[1],
      expected,
      "a precache file or the service worker changed without restamping CACHE_VERSION"
    );
    for (const urlPath of readShellPaths(source)) {
      assert.equal(fs.existsSync(resolvePrecacheFile(root, urlPath)), true, urlPath);
    }
  });

  test("changing a precache file changes the stamp", () => {
    const source = fs.readFileSync(swPath, "utf8");
    const before = computeShellStamp(root, source);
    const cssPath = resolvePrecacheFile(root, "/app/css/app.css");
    const original = fs.readFileSync(cssPath);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "csl-sw-stamp-"));
    try {
      fs.mkdirSync(path.join(dir, "app", "css"), { recursive: true });
      for (const urlPath of readShellPaths(source)) {
        const from = resolvePrecacheFile(root, urlPath);
        const to = resolvePrecacheFile(dir, urlPath);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
      }
      fs.appendFileSync(resolvePrecacheFile(dir, "/app/css/app.css"), "\n/* stamp-test */\n");
      const after = computeShellStamp(dir, source);
      assert.notEqual(after, before);
      assert.equal(fs.readFileSync(cssPath).equals(original), true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("service worker fetch policy", () => {
  test("/api/* requests are never cached", async () => {
    const source = fs.readFileSync(swPath, "utf8");
    const fetched = [];
    const worker = loadWorker(source, async (request) => {
      fetched.push(typeof request === "string" ? request : request.url);
      return { ok: true, clone() { return this; } };
    });

    await dispatch(worker.listeners, "install", {});
    const putsAfterInstall = worker.ops.filter((op) => op.op === "put").length;

    const apiEvent = await dispatch(worker.listeners, "fetch", {
      request: {
        method: "GET",
        url: "https://curesoullife.test/api/member/practice-play?slug=morning-breath",
        mode: "cors",
        headers: { get() { return "application/json"; } }
      }
    });

    assert.equal(apiEvent.responded, undefined);
    assert.equal(fetched.length, 0);
    assert.equal(worker.ops.filter((op) => op.op === "put").length, putsAfterInstall);
    assert.equal(
      worker.ops.some((op) => String(op.url || "").includes("/api/")),
      false
    );
  });

  test("own JS is network-first and install claims the new worker", async () => {
    const source = fs.readFileSync(swPath, "utf8");
    const worker = loadWorker(source, async () => ({
      ok: true,
      source: "network",
      clone() { return this; }
    }));

    await dispatch(worker.listeners, "install", {});
    assert.equal(worker.self.skipped, true);

    worker.stores.set("csl-app-shell-old", new Map([["/js/auth-api.js", { source: "stale" }]]));
    await dispatch(worker.listeners, "activate", {});
    assert.equal(worker.self.claimed, true);
    assert.equal(worker.stores.has("csl-app-shell-old"), false);

    const jsEvent = await dispatch(worker.listeners, "fetch", {
      request: {
        method: "GET",
        url: "https://curesoullife.test/js/auth-api.js",
        mode: "cors",
        headers: { get() { return "*/*"; } }
      }
    });
    const response = await jsEvent.responsePromise;
    assert.equal(jsEvent.responded, true);
    assert.equal(response.source, "network");
  });
});
