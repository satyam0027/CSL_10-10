import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const auth = require(join(dirname(fileURLToPath(import.meta.url)), "../js/auth-return.js"));

const {
  AUTH_RETURN_FALLBACK,
  AUTH_RETURN_PARAM,
  sanitizeReturnPath,
  isAllowedReturnPath,
  getReturnPathFromSearch,
  withReturnParam,
  isAuthHref,
  enhanceAuthLinks,
  currentPageReturnPath
} = auth;

describe("sanitizeReturnPath allow-list", () => {
  test("accepts /app/ fallback target and index", () => {
    assert.equal(sanitizeReturnPath("/app/"), "/app/");
    assert.equal(sanitizeReturnPath("/app"), "/app/");
    assert.equal(sanitizeReturnPath("/app/index.html"), "/app/index.html");
  });

  test("accepts practice, course, check-in and guidance trees", () => {
    assert.equal(sanitizeReturnPath("/practices/yoga-nidra/"), "/practices/yoga-nidra/");
    assert.equal(sanitizeReturnPath("/app/practices/"), "/app/practices/");
    assert.equal(sanitizeReturnPath("/app/academy/index.html"), "/app/academy/index.html");
    assert.equal(sanitizeReturnPath("/app/assessment/"), "/app/assessment/");
    assert.equal(sanitizeReturnPath("/app/experts/"), "/app/experts/");
    assert.equal(sanitizeReturnPath("/guided-practices/"), "/guided-practices/");
    assert.equal(sanitizeReturnPath("/academy/learning-pathways/"), "/academy/learning-pathways/");
    assert.equal(sanitizeReturnPath("/programs/life-reset-check-in/"), "/programs/life-reset-check-in/");
    assert.equal(sanitizeReturnPath("/guidance/yoga-expert/"), "/guidance/yoga-expert/");
    assert.equal(sanitizeReturnPath("/personal-guidance/"), "/personal-guidance/");
    assert.equal(sanitizeReturnPath("/mentorship/"), "/mentorship/");
  });

  test("rejects paths outside the allow-list and falls back to /app/", () => {
    assert.equal(sanitizeReturnPath("/about/"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("/contact/"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("/login/"), AUTH_RETURN_FALLBACK);
    assert.equal(isAllowedReturnPath("/about/"), false);
  });
});

describe("sanitizeReturnPath rejects unsafe values", () => {
  test("rejects full URLs", () => {
    assert.equal(sanitizeReturnPath("https://evil.example/phish"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("http://evil.example"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("javascript:alert(1)"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("https://curesoullife.org/app/practices/"), AUTH_RETURN_FALLBACK);
  });

  test("player return path rejects unsafe values used after sign-up", () => {
    const player = "/app/practices/player/?slug=published-rest";
    assert.equal(sanitizeReturnPath(player), player);
    assert.equal(sanitizeReturnPath("//evil.com"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("//evil.com/app/practices/player/?slug=published-rest"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("javascript:alert(1)"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("/app/practices/player/?slug=published-rest\\"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("/app\\practices\\player"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("/app/practices/player/../admin/"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("/app/../practices/player/?slug=published-rest"), AUTH_RETURN_FALLBACK);
    assert.equal(
      withReturnParam("/register/", player),
      "/register/?return=%2Fapp%2Fpractices%2Fplayer%2F%3Fslug%3Dpublished-rest"
    );
  });

  test("rejects protocol-relative and double-slash paths", () => {
    assert.equal(sanitizeReturnPath("//evil.example"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("//evil.example/app/"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("///evil.example"), AUTH_RETURN_FALLBACK);
  });

  test("rejects backslashes and encoded backslashes", () => {
    assert.equal(sanitizeReturnPath("/app/practices\\..\\login"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("/app/%5c..%5c"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("/app/%5Csecret"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("/\\evil.example"), AUTH_RETURN_FALLBACK);
  });

  test("rejects path traversal and empty values", () => {
    assert.equal(sanitizeReturnPath("/app/../login/"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("/app/../x"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath("/guided-practices/../../etc/passwd"), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath(""), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath(null), AUTH_RETURN_FALLBACK);
    assert.equal(sanitizeReturnPath(undefined), AUTH_RETURN_FALLBACK);
  });

  test("keeps a safe query and strips hash before allow-list check", () => {
    assert.equal(sanitizeReturnPath("/app/practices/?x=1#y"), "/app/practices/?x=1");
    assert.equal(
      sanitizeReturnPath("/app/practices/player/?slug=test-yoga-nidra-short"),
      "/app/practices/player/?slug=test-yoga-nidra-short"
    );
    assert.equal(
      sanitizeReturnPath("/app/practices/player/?slug=published-rest"),
      "/app/practices/player/?slug=published-rest"
    );
    assert.equal(sanitizeReturnPath("/app/practices/?next=https://evil.example"), "/app/practices/");
    assert.equal(
      sanitizeReturnPath("/app/practices/player/?slug=test-yoga-nidra-short&next=https://evil.example"),
      "/app/practices/player/?slug=test-yoga-nidra-short"
    );
    assert.equal(sanitizeReturnPath("/about/?next=/app/"), AUTH_RETURN_FALLBACK);
  });
});

describe("query helpers", () => {
  test("reads and sanitizes the return query param", () => {
    assert.equal(getReturnPathFromSearch("?return=/app/practices/"), "/app/practices/");
    assert.equal(getReturnPathFromSearch("?return=https://evil.example"), AUTH_RETURN_FALLBACK);
    assert.equal(getReturnPathFromSearch(""), AUTH_RETURN_FALLBACK);
    assert.equal(AUTH_RETURN_PARAM, "return");
  });

  test("withReturnParam appends a sanitized return path", () => {
    assert.equal(
      withReturnParam("/login/index.html", "/app/practices/"),
      "/login/index.html?return=%2Fapp%2Fpractices%2F"
    );
    assert.equal(
      withReturnParam("/register/index.html", "//evil.example"),
      "/register/index.html?return=%2Fapp%2F"
    );
    assert.equal(
      withReturnParam("/app/login/index.html?return=/about/", "/app/experts/"),
      "/app/login/index.html?return=%2Fapp%2Fexperts%2F"
    );
  });
});

describe("link enhancement", () => {
  test("detects login and register hrefs including /app/", () => {
    assert.equal(isAuthHref("/login/index.html"), true);
    assert.equal(isAuthHref("/register/"), true);
    assert.equal(isAuthHref("/app/login/"), true);
    assert.equal(isAuthHref("/app/register/index.html"), true);
    assert.equal(isAuthHref("/app/practices/"), false);
    assert.equal(isAuthHref("/contact/index.html"), false);
  });

  test("enhanceAuthLinks rewrites only auth anchors", () => {
    const links = [
      {
        href: "/login/index.html",
        getAttribute(name) { return name === "href" ? this.href : null; },
        setAttribute(name, value) { if (name === "href") this.href = value; }
      },
      {
        href: "/app/practices/",
        getAttribute(name) { return name === "href" ? this.href : null; },
        setAttribute(name, value) { if (name === "href") this.href = value; }
      },
      {
        href: "../register/index.html",
        getAttribute(name) { return name === "href" ? this.href : null; },
        setAttribute(name, value) { if (name === "href") this.href = value; }
      }
    ];
    const root = {
      querySelectorAll(selector) {
        assert.equal(selector, "a[href]");
        return links;
      }
    };

    enhanceAuthLinks(root, "/guidance/free-expert/");
    assert.match(links[0].href, /return=%2Fguidance%2Ffree-expert%2F/);
    assert.equal(links[1].href, "/app/practices/");
    assert.match(links[2].href, /return=%2Fguidance%2Ffree-expert%2F/);
  });

  test("enhanceAuthLinks keeps an existing player return on the landing page", () => {
    const playerReturn = "/register/?return=%2Fapp%2Fpractices%2Fplayer%2F%3Fslug%3Dpublished-rest";
    const loginReturn = "/login/?return=%2Fapp%2Fpractices%2Fplayer%2F%3Fslug%3Dpublished-rest";
    const links = [
      {
        href: playerReturn,
        getAttribute(name) { return name === "href" ? this.href : null; },
        setAttribute(name, value) { if (name === "href") this.href = value; }
      },
      {
        href: loginReturn,
        getAttribute(name) { return name === "href" ? this.href : null; },
        setAttribute(name, value) { if (name === "href") this.href = value; }
      },
      {
        href: "/register/index.html",
        getAttribute(name) { return name === "href" ? this.href : null; },
        setAttribute(name, value) { if (name === "href") this.href = value; }
      }
    ];
    const root = {
      querySelectorAll(selector) {
        assert.equal(selector, "a[href]");
        return links;
      }
    };

    enhanceAuthLinks(root, "/guided-practices/published-rest/");
    assert.match(links[0].href, /return=%2Fapp%2Fpractices%2Fplayer%2F%3Fslug%3Dpublished-rest/);
    assert.doesNotMatch(links[0].href, /guided-practices%2Fpublished-rest/);
    assert.match(links[1].href, /return=%2Fapp%2Fpractices%2Fplayer%2F%3Fslug%3Dpublished-rest/);
    assert.match(links[2].href, /return=%2Fguided-practices%2Fpublished-rest%2F/);
  });

  test("currentPageReturnPath only yields allow-listed pathnames", () => {
    assert.equal(currentPageReturnPath({ pathname: "/app/practices/", search: "" }), "/app/practices/");
    assert.equal(
      currentPageReturnPath({ pathname: "/app/practices/player/", search: "?slug=test-yoga-nidra-short" }),
      "/app/practices/player/?slug=test-yoga-nidra-short"
    );
    assert.equal(currentPageReturnPath({ pathname: "/about/", search: "" }), null);
  });
});
