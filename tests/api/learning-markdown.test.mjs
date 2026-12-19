/**
 * Part 7 limited Markdown: escape first, then a few safe tags only.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";

const require = createRequire(import.meta.url);
const {
  renderLearningMarkdown,
  validateLearningMarkdown,
  MAX_MARKDOWN_LENGTH
} = require("../../api/_lib/learning-markdown.js");

const ALLOWED_TAGS = new Set(["p", "h2", "h3", "ul", "li", "strong", "a"]);
const REL = 'rel="noopener noreferrer nofollow"';

function assertOnlySafeTags(html, label) {
  const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9]*)([^>]*)>/g;
  let m;
  while ((m = tagRe.exec(html))) {
    const name = m[1].toLowerCase();
    assert.ok(ALLOWED_TAGS.has(name), (label || "") + " unexpected tag <" + name + "> in " + html);
    const attrs = m[2];
    if (m[0].charAt(1) === "/") continue;
    if (name === "a") {
      assert.match(attrs, /^ href="https:\/\/[^"]+" rel="noopener noreferrer nofollow"$/, label + " " + m[0]);
    } else {
      assert.equal(attrs, "", (label || "") + " attributes on <" + name + ">");
    }
  }
  assert.doesNotMatch(html, /<[^>]*\son[a-z]+\s*=/i, (label || "") + " event handler attribute");
  assert.doesNotMatch(html, /href="(?!https:\/\/)/i, (label || "") + " non-https href");
}

function codes(problems) {
  return problems.map((p) => p.code);
}

describe("renderLearningMarkdown escapes before formatting", () => {
  test("<script> is escaped, never a tag", () => {
    const html = renderLearningMarkdown("Hello <script>alert(1)</script>");
    assert.equal(html, "<p>Hello &lt;script&gt;alert(1)&lt;/script&gt;</p>");
    assertOnlySafeTags(html, "script");
    assert.ok(codes(validateLearningMarkdown("<script>alert(1)</script>")).includes("html_not_allowed"));
  });

  test("<img onerror> is escaped text", () => {
    const html = renderLearningMarkdown('<img src=x onerror="alert(1)">');
    assert.doesNotMatch(html, /<img/i);
    assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
    assertOnlySafeTags(html, "img");
    assert.ok(codes(validateLearningMarkdown('<img src=x onerror="alert(1)">')).includes("html_not_allowed"));
  });

  test("javascript: links are not linked and are reported", () => {
    for (const src of [
      "[click](javascript:alert(1))",
      "[click](JavaScript:alert(1))",
      "[click](javascript:alert`1`)",
      "[click]( javascript:alert(1))"
    ]) {
      const html = renderLearningMarkdown(src);
      assert.doesNotMatch(html, /<a /, src);
      assertOnlySafeTags(html, src);
      const problems = validateLearningMarkdown(src);
      assert.ok(problems.length > 0, src);
    }
    assert.ok(codes(validateLearningMarkdown("[click](javascript:alert(1))")).includes("link_blocked"));
  });

  test("data:, http, mailto and relative links are refused", () => {
    const cases = [
      ["[x](data:text/html;base64,PHNjcmlwdD4=)", "link_blocked"],
      ["[x](http://example.org)", "link_not_https"],
      ["[x](mailto:someone@example.org)", "link_blocked"],
      ["[x](/relative/page)", "link_not_https"],
      ["[x](//example.org)", "link_not_https"],
      ["[x](HTTPS://example.org)", "link_not_https"]
    ];
    for (const [src, code] of cases) {
      const html = renderLearningMarkdown(src);
      assert.doesNotMatch(html, /<a /, src);
      assertOnlySafeTags(html, src);
      assert.ok(codes(validateLearningMarkdown(src)).includes(code), src + " -> " + code);
    }
  });

  test("https link renders with rel noopener noreferrer nofollow and escaped &", () => {
    const html = renderLearningMarkdown("Read [the guide](https://example.org/a?b=1&c=2) today.");
    assert.equal(
      html,
      '<p>Read <a href="https://example.org/a?b=1&amp;c=2" ' + REL + ">the guide</a> today.</p>"
    );
    assert.deepEqual(validateLearningMarkdown("Read [the guide](https://example.org/a?b=1&c=2) today."), []);
  });

  test("a link with quotes in it never breaks out of the attribute", () => {
    const cases = [
      '[x](https://a.test/"onmouseover="alert(1))',
      '[x](https://a.test/"onmouseover="x")',
      "[x](https://a.test/'onmouseover='x')",
      '[x](https://a.test/x" onclick="y)',
      "[x](https://a.test/<script>)"
    ];
    for (const src of cases) {
      const html = renderLearningMarkdown(src);
      assert.doesNotMatch(html, /<a /, src);
      assert.doesNotMatch(html, /"\s*on[a-z]+=/i, src);
      assertOnlySafeTags(html, src);
      assert.ok(validateLearningMarkdown(src).length > 0, src);
    }
  });

  test("nested and odd brackets stay safe", () => {
    assert.equal(
      renderLearningMarkdown("[[a](https://a.test)]"),
      '<p>[<a href="https://a.test" ' + REL + ">a</a>]</p>"
    );
    assert.equal(
      renderLearningMarkdown("[a [b](https://b.test) c]"),
      '<p>[a <a href="https://b.test" ' + REL + ">b</a> c]</p>"
    );
    const odd = [
      "]]]((([[[",
      "[a](https://a.test",
      "[a]](https://a.test)",
      "[](https://a.test)",
      "[a](https://a.test/Foo_(bar))",
      "[a](https://a.test) [b](javascript:x) [c](https://c.test)",
      "[" + "[".repeat(200) + "x](https://a.test)"
    ];
    for (const src of odd) {
      const html = renderLearningMarkdown(src);
      assertOnlySafeTags(html, src);
    }
    assert.ok(codes(validateLearningMarkdown("[](https://a.test)")).includes("link_text_missing"));
    assert.ok(codes(validateLearningMarkdown("[a](https://a.test/Foo_(bar))")).includes("link_invalid"));
    const mixed = renderLearningMarkdown("[a](https://a.test) [b](javascript:x) [c](https://c.test)");
    assert.equal((mixed.match(/<a /g) || []).length, 2);
  });

  test("very long input renders quickly and stays safe", () => {
    const inputs = [
      "[".repeat(60000) + "a".repeat(60000),
      "**".repeat(60000),
      "[a](https://x".repeat(10000),
      ("<script>alert(1)</script> **b** [l](https://a.test)\n").repeat(5000),
      "#".repeat(100000) + " x",
      "- " + "a".repeat(200000)
    ];
    for (const src of inputs) {
      const started = Date.now();
      const html = renderLearningMarkdown(src);
      const problems = validateLearningMarkdown(src);
      const elapsed = Date.now() - started;
      assert.ok(elapsed < 2000, "took " + elapsed + "ms");
      assert.doesNotMatch(html, /<script/i);
      assertOnlySafeTags(html, "long");
      assert.ok(problems.length <= 50);
    }
    for (const src of ["[a](".repeat(4999), "[a](https://x".repeat(1530)]) {
      assert.ok(src.length <= MAX_MARKDOWN_LENGTH);
      const started = Date.now();
      validateLearningMarkdown(src);
      renderLearningMarkdown(src);
      assert.ok(Date.now() - started < 500, "worst case within the limit stays fast");
    }
    const tooLong = "a".repeat(MAX_MARKDOWN_LENGTH + 1);
    assert.ok(codes(validateLearningMarkdown(tooLong)).includes("too_long"));
    assert.deepEqual(validateLearningMarkdown("a".repeat(MAX_MARKDOWN_LENGTH)), []);
  });

  test("Hindi (Devanagari) text passes through headings, bold, lists and links", () => {
    const src = [
      "## ध्यान का अभ्यास",
      "",
      "यह **महत्वपूर्ण** है। श्वास पर ध्यान दें।",
      "दूसरी पंक्ति।",
      "",
      "### छोटे कदम",
      "- पहला कदम",
      "- [स्रोत पढ़ें](https://example.org/हिंदी-लेख)"
    ].join("\n");
    const html = renderLearningMarkdown(src);
    assert.equal(
      html,
      [
        "<h2>ध्यान का अभ्यास</h2>",
        "<p>यह <strong>महत्वपूर्ण</strong> है। श्वास पर ध्यान दें। दूसरी पंक्ति।</p>",
        "<h3>छोटे कदम</h3>",
        '<ul><li>पहला कदम</li><li><a href="https://example.org/हिंदी-लेख" ' + REL + ">स्रोत पढ़ें</a></li></ul>"
      ].join("\n")
    );
    assert.deepEqual(validateLearningMarkdown(src), []);
  });

  test("empty input", () => {
    for (const src of ["", null, undefined, "   ", "\n\n\t\n"]) {
      assert.equal(renderLearningMarkdown(src), "");
      assert.deepEqual(validateLearningMarkdown(src), []);
    }
  });

  test("allowed formatting: paragraphs, ## and ###, bold, lists", () => {
    const html = renderLearningMarkdown("## Title\n### Sub\nline one\nline two\n\n**bold** text\n\n- a\n- b\n\nend");
    assert.equal(
      html,
      [
        "<h2>Title</h2>",
        "<h3>Sub</h3>",
        "<p>line one line two</p>",
        "<p><strong>bold</strong> text</p>",
        "<ul><li>a</li><li>b</li></ul>",
        "<p>end</p>"
      ].join("\n")
    );
  });

  test("images, code, tables, other headings and raw HTML are not rendered and are reported", () => {
    const image = renderLearningMarkdown("![alt](https://a.test/x.png)");
    assert.doesNotMatch(image, /<img/i);
    assertOnlySafeTags(image, "image");
    assert.ok(codes(validateLearningMarkdown("![alt](https://a.test/x.png)")).includes("image_not_allowed"));

    const code = renderLearningMarkdown("Use `rm -rf` here");
    assert.doesNotMatch(code, /<code/i);
    assert.ok(codes(validateLearningMarkdown("Use `rm -rf` here")).includes("code_not_allowed"));

    assert.ok(codes(validateLearningMarkdown("| a | b |\n|---|---|")).includes("table_not_allowed"));
    assert.equal(renderLearningMarkdown("# Big"), "<p># Big</p>");
    assert.equal(renderLearningMarkdown("#### Small"), "<p>#### Small</p>");
    assert.ok(codes(validateLearningMarkdown("# Big")).includes("heading_not_allowed"));
    assert.ok(codes(validateLearningMarkdown("#### Small")).includes("heading_not_allowed"));
    assert.ok(codes(validateLearningMarkdown("<b>hi</b>")).includes("html_not_allowed"));
  });

  test("bold never lands inside an href, and control characters cannot forge link tokens", () => {
    const html = renderLearningMarkdown("[a](https://a.test/**x**) and **[b](https://b.test)**");
    assert.match(html, /href="https:\/\/a\.test\/\*\*x\*\*"/);
    assert.match(html, /<strong><a href="https:\/\/b\.test" [^>]+>b<\/a><\/strong>/);
    assertOnlySafeTags(html, "bold-href");

    const forged = renderLearningMarkdown("x\u00000\u0000y [a](https://a.test)");
    assert.equal(forged, '<p>x0y <a href="https://a.test" ' + REL + ">a</a></p>");
  });
});
