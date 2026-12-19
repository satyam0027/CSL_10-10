"use strict";

/**
 * Limited Markdown for learning module written content (Part 7).
 * Everything is HTML-escaped FIRST. Only these are then turned into tags:
 *   blank line = new paragraph, "## " and "### " headings, **bold**,
 *   "- " bullet lists, and [text](https://...) links.
 * No images, raw HTML, code, tables, or non-https links.
 */

const { escapeHtml } = require("./html-escape");

const MAX_MARKDOWN_LENGTH = 20000;
const MAX_PROBLEMS = 50;
const LINK_REL = "noopener noreferrer nofollow";
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
// Runs on escaped text. Label and URL classes exclude their own delimiters,
// so a failed match never backtracks past the next bracket. URLs over 2048
// characters are left as text (the validator uses the same cap).
const LINK_PATTERN = /\[([^\[\]\n]+)\]\((https:\/\/[^\s()]{1,2040})\)/g;
const BOLD_PATTERN = /\*\*([^*\n]+)\*\*/g;
const ESCAPED_UNSAFE_IN_URL = /&quot;|&#39;|&lt;|&gt;/;
const TOKEN = "\u0000";
const TOKEN_PATTERN = /\u0000(\d+)\u0000/g;
const HEADING_PATTERN = /^(#{2,3}) +(.+)$/;
const LIST_PATTERN = /^- +(.+)$/;

function normalize(text) {
  return String(text == null ? "" : text)
    .replace(/\r\n?/g, "\n")
    .replace(/[\u2028\u2029]/g, "\n")
    .replace(CONTROL_CHARS, "");
}

function renderBold(escaped) {
  return escaped.replace(BOLD_PATTERN, "<strong>$1</strong>");
}

function renderInline(escaped) {
  const links = [];
  const tokenised = escaped.replace(LINK_PATTERN, function (whole, label, url) {
    if (ESCAPED_UNSAFE_IN_URL.test(url)) return whole;
    links.push('<a href="' + url + '" rel="' + LINK_REL + '">' + renderBold(label) + "</a>");
    return TOKEN + (links.length - 1) + TOKEN;
  });
  return renderBold(tokenised).replace(TOKEN_PATTERN, function (_m, index) {
    return links[Number(index)] || "";
  });
}

/**
 * @param {string} text
 * @returns {string} safe HTML
 */
function renderLearningMarkdown(text) {
  const source = normalize(text);
  if (!source.trim()) return "";
  const lines = escapeHtml(source).split("\n");
  const out = [];
  let paragraph = [];
  let list = [];

  function flushParagraph() {
    if (!paragraph.length) return;
    out.push("<p>" + renderInline(paragraph.join(" ")) + "</p>");
    paragraph = [];
  }

  function flushList() {
    if (!list.length) return;
    out.push(
      "<ul>" +
        list
          .map(function (item) {
            return "<li>" + renderInline(item) + "</li>";
          })
          .join("") +
        "</ul>"
    );
    list = [];
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) {
      flushParagraph();
      flushList();
      continue;
    }
    const heading = HEADING_PATTERN.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      const tag = heading[1].length === 2 ? "h2" : "h3";
      out.push("<" + tag + ">" + renderInline(heading[2].trim()) + "</" + tag + ">");
      continue;
    }
    const item = LIST_PATTERN.exec(line);
    if (item) {
      flushParagraph();
      list.push(item[1].trim());
      continue;
    }
    flushList();
    paragraph.push(line);
  }
  flushParagraph();
  flushList();
  return out.join("\n");
}

function linkProblem(label, target) {
  const lower = target.toLowerCase();
  if (!label.trim()) {
    return { code: "link_text_missing", message: "A link needs text inside the square brackets." };
  }
  if (lower.indexOf("javascript:") === 0 || lower.indexOf("vbscript:") === 0) {
    return { code: "link_blocked", message: "Link blocked: script links are not allowed." };
  }
  if (lower.indexOf("data:") === 0) {
    return { code: "link_blocked", message: "Link blocked: data: links are not allowed." };
  }
  if (lower.indexOf("mailto:") === 0) {
    return { code: "link_blocked", message: "Link blocked: email links are not allowed." };
  }
  if (target.indexOf("https://") !== 0) {
    return {
      code: "link_not_https",
      message: "Links must start with https:// (http, relative and other links are not allowed)."
    };
  }
  if (/[\s"'<>\\()]/.test(target) || target.length <= "https://".length) {
    return {
      code: "link_invalid",
      message: "This link contains spaces, quotes, brackets or angle brackets. Use the encoded form (%28, %29, %22)."
    };
  }
  return null;
}

/**
 * @param {string} text
 * @param {{ maxLength?: number }} [options]
 * @returns {Array<{ code: string, line: number, message: string }>}
 */
function validateLearningMarkdown(text, options) {
  const maxLength = (options && Number(options.maxLength)) || MAX_MARKDOWN_LENGTH;
  const source = normalize(text);
  const problems = [];
  if (!source.trim()) return problems;

  function push(code, line, message) {
    if (problems.length < MAX_PROBLEMS) problems.push({ code: code, line: line, message: message });
  }

  if (source.length > maxLength) {
    push("too_long", 0, "Written content must be " + maxLength + " characters or fewer.");
    return problems;
  }

  const lines = source.split("\n");
  for (let i = 0; i < lines.length && problems.length < MAX_PROBLEMS; i += 1) {
    const line = lines[i];
    const n = i + 1;
    const trimmed = line.trim();
    if (/<\s*\/?\s*[A-Za-z!?]/.test(line)) {
      push("html_not_allowed", n, "Raw HTML is not allowed. Remove the <...> tag.");
    }
    if (line.indexOf("![") !== -1) {
      push("image_not_allowed", n, "Images are not allowed in written content.");
    }
    if (line.indexOf("`") !== -1) {
      push("code_not_allowed", n, "Backticks and code are not allowed.");
    }
    if (trimmed.charAt(0) === "|") {
      push("table_not_allowed", n, "Tables are not allowed.");
    }
    if (/^#+(\s|$)/.test(trimmed) && !/^#{2,3} +\S/.test(trimmed)) {
      push("heading_not_allowed", n, "Only ## and ### headings are allowed.");
    }
    const linkRe = /\[([^\[\]\n]*)\]\(([^)\n]{0,2048})\)/g;
    let match;
    while ((match = linkRe.exec(line)) && problems.length < MAX_PROBLEMS) {
      const found = linkProblem(match[1], match[2]);
      if (found) push(found.code, n, found.message);
    }
  }
  return problems;
}

module.exports = {
  renderLearningMarkdown,
  validateLearningMarkdown,
  MAX_MARKDOWN_LENGTH,
  LINK_REL
};
