/**
 * Member module page (Part 7 Step 5): /app/learn/module/?m=<slug>.
 * Every value from the server is placed with textContent or setAttribute.
 * The written lesson arrives as the server's sanitised HTML and is rebuilt
 * node by node from an allow-list; nothing is ever assigned to innerHTML.
 * Reflection answers stay in the text boxes: never sent, saved, logged or
 * put in localStorage / sessionStorage. Print and Copy read them from memory.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CSLLearnModule = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  var MAX_SLUG = 80;
  var YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
  var EMBED_BASE = "https://www.youtube-nocookie.com/embed/";
  var WATCH_BASE = "https://www.youtube.com/watch?v=";
  var LINK_REL = "noopener noreferrer nofollow";
  var IFRAME_ALLOW = "encrypted-media; picture-in-picture; fullscreen";
  var IFRAME_SANDBOX = "allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox";
  var PLAYER_HREF_RE = /^\/app\/practices\/player\/\?slug=[A-Za-z0-9%._~-]+$/;
  var PERSPECTIVE_TYPES = ["ancient_wisdom", "philosophical_interpretation", "founder_perspective"];
  var TYPE_LABELS = {
    established_science: "Established science",
    emerging_research: "Emerging research",
    ancient_wisdom: "Ancient wisdom",
    philosophical_interpretation: "Philosophical interpretation",
    founder_perspective: "Founder perspective",
    expert_experience: "Expert experience",
    practical_exercise: "Practical exercise"
  };
  var EXPERT_TYPES = ["psychology", "medical", "financial", "yoga", "ayurveda", "other"];

  /* ---------- pure helpers (tested directly) ---------- */

  function slugFromSearch(search) {
    var raw = "";
    try {
      raw = new URLSearchParams(String(search || "")).get("m") || "";
    } catch (_err) {
      raw = "";
    }
    raw = raw.trim().toLowerCase();
    return raw.length <= MAX_SLUG && SLUG_RE.test(raw) ? raw : "";
  }

  function moduleHref(slug) {
    return "/app/learn/module/?m=" + encodeURIComponent(String(slug || ""));
  }

  function pathwayHref(slug) {
    return "/app/learn/pathway/?p=" + encodeURIComponent(String(slug || ""));
  }

  function practiceHref(practice) {
    if (practice && typeof practice.href === "string" && PLAYER_HREF_RE.test(practice.href)) return practice.href;
    return "/app/practices/player/?slug=" + encodeURIComponent(String((practice && practice.slug) || ""));
  }

  function embedUrl(id) {
    return YOUTUBE_ID_RE.test(String(id || "")) ? EMBED_BASE + id : "";
  }

  function watchUrl(id) {
    return YOUTUBE_ID_RE.test(String(id || "")) ? WATCH_BASE + id : "";
  }

  function needsPerspectiveNote(types) {
    return (Array.isArray(types) ? types : []).some(function (t) {
      return PERSPECTIVE_TYPES.indexOf(t) !== -1;
    });
  }

  function fill(template, vars) {
    return String(template).replace(/\{(\w+)\}/g, function (whole, key) {
      return vars && vars[key] != null ? String(vars[key]) : whole;
    });
  }

  function isSafeHttps(url) {
    return typeof url === "string" && url.length <= 2048 && /^https:\/\/[^\s"'<>\\()]+$/.test(url);
  }

  /** Splits a reference into text and (at most one) https link part. */
  function referenceParts(ref) {
    var text = ref && typeof ref.text === "string" ? ref.text : "";
    var url = ref && isSafeHttps(ref.url) ? ref.url : null;
    if (!url) return [{ text: text }];
    var at = text.indexOf(url);
    if (at === -1) return [{ text: text + " " }, { href: url, text: url }];
    var parts = [];
    if (at > 0) parts.push({ text: text.slice(0, at) });
    parts.push({ href: url, text: url });
    if (at + url.length < text.length) parts.push({ text: text.slice(at + url.length) });
    return parts;
  }

  /** Plain text for Print / Copy, built only from what is on the page now. */
  function reflectionText(heading, questions, answers) {
    var lines = [String(heading || ""), ""];
    (questions || []).forEach(function (question, i) {
      lines.push(i + 1 + ". " + question);
      var answer = String((answers && answers[i]) || "").trim();
      lines.push(answer || "—");
      lines.push("");
    });
    return lines.join("\n").trim() + "\n";
  }

  function hasAnyAnswer(answers) {
    return (answers || []).some(function (a) {
      return String(a || "").trim() !== "";
    });
  }

  function formatDate(iso, lang) {
    var d = new Date(String(iso || ""));
    if (isNaN(d.getTime())) return "";
    try {
      return d.toLocaleDateString(lang === "hi" ? "hi-IN" : "en-GB", {
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "UTC"
      });
    } catch (_err) {
      return d.toISOString().slice(0, 10);
    }
  }

  function domainTitle(domain, lang) {
    if (!domain) return "";
    if (lang === "hi" && domain.title_hi) return domain.title_hi;
    return domain.title_en || domain.slug || "";
  }

  /* ---------- written lesson: allow-list rebuild ---------- */

  var WRITTEN_TOKEN =
    /<(\/?)(p|h2|h3|ul|li|strong)>|<a href="(https:\/\/[^"<>\s]+)" rel="noopener noreferrer nofollow">|<\/a>/g;
  // The page already uses h2 for its sections, so lesson headings move down one level.
  var WRITTEN_TAGS = { p: "p", h2: "h3", h3: "h4", ul: "ul", li: "li", strong: "strong" };
  var ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };

  function decodeEntities(text) {
    return String(text).replace(/&(?:amp|lt|gt|quot|#39);/g, function (m) {
      return ENTITIES[m];
    });
  }

  /**
   * Only p, h2, h3, ul, li, strong and https links become elements. Anything
   * else in the string, including other tags, ends up as plain text.
   */
  function renderWritten(doc, box, html) {
    clearNode(box);
    var source = String(html || "");
    var stack = [box];
    var last = 0;
    var match;

    function top() {
      return stack[stack.length - 1];
    }
    function addText(text) {
      if (text) top().appendChild(doc.createTextNode(decodeEntities(text)));
    }
    function open(tag) {
      var el = doc.createElement(tag);
      top().appendChild(el);
      stack.push(el);
      return el;
    }
    function close(tag) {
      if (stack.length > 1 && String(top().tagName).toLowerCase() === tag) stack.pop();
    }

    WRITTEN_TOKEN.lastIndex = 0;
    while ((match = WRITTEN_TOKEN.exec(source))) {
      addText(source.slice(last, match.index));
      last = WRITTEN_TOKEN.lastIndex;
      if (match[2]) {
        if (match[1]) close(WRITTEN_TAGS[match[2]]);
        else open(WRITTEN_TAGS[match[2]]);
      } else if (match[3]) {
        var href = decodeEntities(match[3]);
        if (isSafeHttps(href)) {
          var link = open("a");
          link.setAttribute("href", href);
          link.setAttribute("rel", LINK_REL);
          link.setAttribute("target", "_blank");
        }
      } else {
        close("a");
      }
    }
    addText(source.slice(last));
  }

  /* ---------- DOM ---------- */

  var state = {
    slug: "",
    data: null,
    saved: false,
    progress: "not_started",
    busy: false,
    opened: false,
    questionsFor: ""
  };

  function q(selector) {
    return typeof document === "undefined" ? null : document.querySelector(selector);
  }

  function clearNode(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function show(node, on) {
    if (node) node.hidden = !on;
  }

  function label(key, fallback) {
    var el = q('[data-learn-i18n] [data-i18n="' + key + '"]');
    var text = el && el.textContent ? el.textContent.trim() : "";
    return text || fallback;
  }

  function uiLang() {
    var el = typeof document !== "undefined" ? document.documentElement : null;
    var lang = (el && (el.getAttribute("data-ui-lang") || el.getAttribute("lang"))) || "en";
    return lang.indexOf("hi") === 0 ? "hi" : "en";
  }

  function make(tag, text, attrs) {
    var el = document.createElement(tag);
    if (text != null) el.textContent = text;
    Object.keys(attrs || {}).forEach(function (name) {
      el.setAttribute(name, attrs[name]);
    });
    return el;
  }

  function setStatus(selector, message) {
    var el = q(selector);
    if (el) el.textContent = message || "";
  }

  function showState(name) {
    show(q("[data-module-loading]"), name === "loading");
    show(q("[data-module-not-found]"), name === "notFound");
    show(q("[data-module-error]"), name === "error");
    show(q("[data-module-content]"), name === "content");
    var rootEl = q("[data-learn-module]");
    if (rootEl) rootEl.setAttribute("aria-busy", name === "loading" ? "true" : "false");
  }

  function loginRedirect() {
    var back = state.slug ? moduleHref(state.slug) : "/app/learn/";
    window.location.replace("/app/login/index.html?return=" + encodeURIComponent(back));
  }

  function contentLang(node, lang) {
    if (node) node.setAttribute("lang", lang === "hi" ? "hi" : "en");
  }

  function renderHeader(m, lang) {
    setStatus("[data-module-domain]", domainTitle(m.knowledge_domain, lang));
    var title = q("[data-module-title]");
    if (title) {
      title.textContent = m.title || "";
      contentLang(title, m.language);
    }
    var summary = q("[data-module-summary]");
    if (summary) {
      summary.textContent = m.summary || "";
      summary.hidden = !m.summary;
      contentLang(summary, m.language);
    }
    if (typeof document !== "undefined" && m.title) document.title = m.title + " · CureSoulLife App";

    var facts = q("[data-module-facts]");
    clearNode(facts);
    if (facts) {
      facts.appendChild(
        make(
          "li",
          m.estimated_minutes
            ? fill(label("learn.minutes", "{n} min"), { n: m.estimated_minutes })
            : label("learn.minutesUnknown", "Time not set")
        )
      );
      var langName = label("contentLang." + (m.language === "hi" ? "hi" : "en"), m.language === "hi" ? "Hindi" : "English");
      facts.appendChild(make("li", fill(label("learnModule.languageLine", "Language: {language}"), { language: langName })));
      if (m.module_code) {
        facts.appendChild(make("li", fill(label("learnModule.moduleCode", "Module {code}"), { code: m.module_code })));
      }
    }

    var types = q("[data-module-types]");
    clearNode(types);
    var typeList = Array.isArray(m.knowledge_types) ? m.knowledge_types : [];
    typeList.forEach(function (type) {
      if (!TYPE_LABELS[type] || !types) return;
      types.appendChild(make("li", label("learnModule.type." + type, TYPE_LABELS[type]), { "data-type": type }));
    });
    show(types, typeList.length > 0);
    show(q("[data-module-perspective]"), needsPerspectiveNote(typeList));

    var parts = [];
    if (m.author_name) parts.push(fill(label("learnModule.byAuthor", "Written by {name}"), { name: m.author_name }));
    if (m.reviewer_name) parts.push(fill(label("learnModule.byReviewer", "Reviewed by {name}"), { name: m.reviewer_name }));
    if (m.expert_reviewer_name) {
      parts.push(
        EXPERT_TYPES.indexOf(m.expert_type) !== -1
          ? fill(label("learnModule.byExpert", "Expert review: {name} ({type})"), {
              name: m.expert_reviewer_name,
              type: label("learnModule.expert." + m.expert_type, m.expert_type)
            })
          : fill(label("learnModule.byExpertNoType", "Expert review: {name}"), { name: m.expert_reviewer_name })
      );
    }
    var reviewed = formatDate(m.last_reviewed_at, lang);
    if (reviewed) parts.push(fill(label("learnModule.lastReviewed", "Last reviewed {date}"), { date: reviewed }));
    setStatus("[data-module-byline]", parts.join(" · "));
  }

  function renderMedia(m) {
    var section = q("[data-module-media]");
    var box = q("[data-module-video]");
    var src = m.main_media_kind === "youtube" ? embedUrl(m.youtube_video_id) : "";
    show(section, !!src);
    if (!src || !box) {
      clearNode(box);
      return;
    }
    var frameTitle = fill(label("learnModule.videoTitle", "Video: {title}"), { title: m.title || "" });
    var existing = box.querySelector("iframe");
    // Re-rendering for a language change must not reload a playing video.
    if (existing && existing.getAttribute("src") === src) {
      existing.setAttribute("title", frameTitle);
    } else {
      clearNode(box);
      box.appendChild(
        make("iframe", null, {
          src: src,
          title: frameTitle,
          loading: "lazy",
          referrerpolicy: "strict-origin-when-cross-origin",
          allow: IFRAME_ALLOW,
          sandbox: IFRAME_SANDBOX,
          allowfullscreen: ""
        })
      );
    }
    var link = q("[data-module-youtube-link]");
    if (link) {
      link.setAttribute("href", watchUrl(m.youtube_video_id));
      link.setAttribute("rel", "noopener noreferrer");
      link.setAttribute("target", "_blank");
    }
  }

  function renderList(sectionSel, listSel, items, lang) {
    var list = q(listSel);
    clearNode(list);
    (items || []).forEach(function (text) {
      if (list) list.appendChild(make("li", text));
    });
    contentLang(list, lang);
    show(q(sectionSel), (items || []).length > 0);
  }

  function renderQuestions(m) {
    var questions = Array.isArray(m.reflection_questions) ? m.reflection_questions : [];
    show(q("[data-module-reflection]"), questions.length > 0);
    // Built once per module so a language change never clears what was typed.
    if (state.questionsFor === m.slug) return;
    var box = q("[data-module-questions]");
    clearNode(box);
    questions.forEach(function (question, i) {
      var id = "module-reflection-" + (i + 1);
      var wrap = make("div", null, { class: "learn-module-question" });
      var lab = make("label", question, { for: id });
      contentLang(lab, m.language);
      wrap.appendChild(lab);
      // No name and no form: the browser never submits these boxes anywhere.
      wrap.appendChild(
        make("textarea", null, {
          id: id,
          rows: "4",
          autocomplete: "off",
          "data-module-answer": String(i)
        })
      );
      if (box) box.appendChild(wrap);
    });
    state.questionsFor = m.slug;
    setStatus("[data-module-reflection-status]", "");
  }

  function currentAnswers() {
    var boxes = typeof document !== "undefined" ? document.querySelectorAll("[data-module-answer]") : [];
    var out = [];
    for (var i = 0; i < boxes.length; i += 1) out.push(boxes[i].value || "");
    return out;
  }

  function renderReferences(m) {
    var list = q("[data-module-reference-list]");
    clearNode(list);
    var refs = Array.isArray(m.references_list) ? m.references_list : [];
    refs.forEach(function (ref) {
      var li = make("li");
      referenceParts(ref).forEach(function (part) {
        if (part.href) {
          li.appendChild(make("a", part.text, { href: part.href, rel: LINK_REL, target: "_blank" }));
        } else if (part.text) {
          li.appendChild(document.createTextNode(part.text));
        }
      });
      if (list) list.appendChild(li);
    });
    contentLang(list, m.language);
    show(q("[data-module-references]"), refs.length > 0);
  }

  function renderPractices(practices) {
    var list = q("[data-module-practice-list]");
    clearNode(list);
    (practices || []).forEach(function (p) {
      if (!p || !p.slug || !list) return;
      var li = make("li");
      var link = make("a", p.title || p.slug, { href: practiceHref(p), class: "learn-module-link" });
      link.addEventListener("click", function () {
        recordPracticeOpen(p.slug);
      });
      li.appendChild(link);
      if (p.minutes) li.appendChild(make("span", fill(label("learn.minutes", "{n} min"), { n: p.minutes }), { class: "learn-card-meta" }));
      list.appendChild(li);
    });
    show(q("[data-module-practices]"), !!(practices && practices.length));
  }

  function renderRelated(modules, lang) {
    var list = q("[data-module-related-list]");
    clearNode(list);
    (modules || []).forEach(function (r) {
      if (!r || !r.slug || !list) return;
      var li = make("li");
      var link = make("a", r.title || r.slug, { href: moduleHref(r.slug), class: "learn-module-link" });
      contentLang(link, r.language);
      li.appendChild(link);
      var meta = [domainTitle(r.knowledge_domain, lang)];
      meta.push(r.estimated_minutes ? fill(label("learn.minutes", "{n} min"), { n: r.estimated_minutes }) : "");
      li.appendChild(make("span", meta.filter(Boolean).join(" · "), { class: "learn-card-meta" }));
      list.appendChild(li);
    });
    show(q("[data-module-related]"), !!(modules && modules.length));
  }

  function renderPartOf(pathways) {
    var holder = q("[data-module-partof-links]");
    clearNode(holder);
    var rows = (pathways || []).filter(function (p) {
      return p && typeof p.slug === "string" && SLUG_RE.test(p.slug);
    });
    rows.forEach(function (p, index) {
      if (!holder) return;
      if (index) holder.appendChild(document.createTextNode(", "));
      var link = make("a", p.title || p.slug, { href: pathwayHref(p.slug), class: "learn-module-link" });
      contentLang(link, p.language);
      holder.appendChild(link);
    });
    show(q("[data-module-partof]"), !!rows.length);
  }

  function renderNav(previous, next) {
    var prev = q("[data-module-prev]");
    var nxt = q("[data-module-next]");
    [
      [prev, previous, "learnModule.previous", "Previous: {title}"],
      [nxt, next, "learnModule.next", "Next: {title}"]
    ].forEach(function (row) {
      var el = row[0];
      var target = row[1];
      if (!el) return;
      if (!target || !target.slug) {
        el.hidden = true;
        return;
      }
      el.textContent = fill(label(row[2], row[3]), { title: target.title || target.slug });
      el.setAttribute("href", moduleHref(target.slug));
      el.hidden = false;
    });
    show(q("[data-module-nav]"), !!((previous && previous.slug) || (next && next.slug)));
  }

  function renderMember() {
    var line = q("[data-module-progress-line]");
    if (line) {
      line.textContent =
        state.progress === "completed"
          ? label("learnModule.completedLine", "You marked this module as completed.")
          : label("learnModule.notCompletedLine", "This module is not marked as completed.");
    }
    var save = q("[data-module-save]");
    if (save) {
      save.textContent = state.saved ? label("learn.saved", "Saved") : label("learn.save", "Save");
      save.setAttribute("aria-pressed", state.saved ? "true" : "false");
      save.disabled = state.busy;
    }
    var complete = q("[data-module-complete]");
    if (complete) {
      var done = state.progress === "completed";
      complete.textContent = done
        ? label("learnModule.markNotCompleted", "Mark as not completed")
        : label("learnModule.markCompleted", "Mark as completed");
      complete.setAttribute("aria-pressed", done ? "true" : "false");
      complete.disabled = state.busy;
    }
  }

  function render() {
    var data = state.data;
    if (!data || !data.module) return;
    var m = data.module;
    var lang = uiLang();
    renderHeader(m, lang);
    renderPartOf(data.pathways);
    renderMedia(m);
    var written = q("[data-module-written]");
    renderWritten(document, written, m.written_html);
    contentLang(written, m.language);
    show(q("[data-module-lesson]"), !!m.written_html);
    renderList("[data-module-insights]", "[data-module-insight-list]", m.key_insights, m.language);
    renderQuestions(m);
    var action = q("[data-module-daily-action]");
    if (action) {
      action.textContent = m.daily_action || "";
      contentLang(action, m.language);
    }
    show(q("[data-module-action]"), !!m.daily_action);
    renderReferences(m);
    renderPractices(data.related_practices);
    renderRelated(data.related_modules, lang);
    renderNav(data.previous, data.next);
    renderMember();
  }

  function activityApi() {
    return typeof window !== "undefined" ? window.CSLMemberActivity : null;
  }

  async function recordOpened() {
    var activity = activityApi();
    if (state.opened || !activity || !activity.openModule) return;
    state.opened = true;
    var result = await activity.openModule(state.slug);
    if (result && result.ok && state.progress === "not_started") {
      state.progress = "in_progress";
      renderMember();
    }
  }

  /**
   * Related practice clicked: one anonymous count through /api/member/activity.
   * Never blocks the link, never touches the dataLayer or any tag manager.
   */
  function recordPracticeOpen(practiceSlug) {
    var activity = activityApi();
    var slug = String(practiceSlug || "");
    if (!activity || !activity.relatedPracticeOpen || !state.slug) return;
    if (!slug || slug.length > MAX_SLUG || !SLUG_RE.test(slug)) return;
    try {
      var pending = activity.relatedPracticeOpen(state.slug, slug);
      if (pending && typeof pending.catch === "function") pending.catch(function () {});
    } catch (_err) {
      /* the link still opens */
    }
  }

  async function toggleSave() {
    var activity = activityApi();
    if (!activity || state.busy) return;
    state.busy = true;
    renderMember();
    var payload = { item_kind: "learning_item", item_key: state.slug };
    var result = state.saved ? await activity.unsaveItem(payload) : await activity.saveItem(payload);
    state.busy = false;
    if (result && result.status === 401) {
      loginRedirect();
      return;
    }
    if (!result || !result.ok) {
      renderMember();
      setStatus("[data-module-status]", label("learnModule.actionFailed", "That change could not be saved. Please try again."));
      return;
    }
    state.saved = !state.saved;
    renderMember();
    setStatus(
      "[data-module-status]",
      state.saved ? label("learnModule.savedNow", "Saved to your library.") : label("learnModule.unsavedNow", "Removed from saved.")
    );
  }

  async function toggleComplete() {
    var activity = activityApi();
    if (!activity || state.busy) return;
    var completing = state.progress !== "completed";
    state.busy = true;
    renderMember();
    var result = completing ? await activity.completeModule(state.slug) : await activity.uncompleteModule(state.slug);
    state.busy = false;
    if (result && result.status === 401) {
      loginRedirect();
      return;
    }
    if (!result || !result.ok || !result.data || !result.data.ok) {
      renderMember();
      setStatus("[data-module-status]", label("learnModule.actionFailed", "That change could not be saved. Please try again."));
      return;
    }
    state.progress = result.data.progress === "completed" ? "completed" : "in_progress";
    renderMember();
    setStatus(
      "[data-module-status]",
      state.progress === "completed"
        ? label("learnModule.completedNow", "Marked as completed.")
        : label("learnModule.notCompletedNow", "Marked as not completed.")
    );
  }

  function printReflection() {
    var m = state.data && state.data.module;
    var sheet = q("[data-module-print-sheet]");
    if (!m || !sheet || typeof window === "undefined" || typeof window.print !== "function") return;
    var questions = Array.isArray(m.reflection_questions) ? m.reflection_questions : [];
    var answers = currentAnswers();
    clearNode(sheet);
    sheet.appendChild(make("h1", fill(label("learnModule.printHeading", "Reflection notes: {title}"), { title: m.title || "" })));
    questions.forEach(function (question, i) {
      sheet.appendChild(make("h2", i + 1 + ". " + question));
      sheet.appendChild(make("p", String(answers[i] || "").trim() || "—"));
    });
    sheet.hidden = false;
    var body = document.body || q("body");
    if (body) body.setAttribute("data-printing-reflection", "true");
    var finished = false;
    function done() {
      if (finished) return;
      finished = true;
      if (body) body.removeAttribute("data-printing-reflection");
      clearNode(sheet);
      sheet.hidden = true;
      if (window.removeEventListener) window.removeEventListener("afterprint", done);
    }
    if (window.addEventListener) window.addEventListener("afterprint", done);
    window.print();
    done();
  }

  async function copyReflection() {
    var m = state.data && state.data.module;
    if (!m) return;
    var answers = currentAnswers();
    if (!hasAnyAnswer(answers)) {
      setStatus("[data-module-reflection-status]", label("learnModule.nothingToCopy", "There are no answers to copy yet."));
      return;
    }
    var text = reflectionText(
      fill(label("learnModule.printHeading", "Reflection notes: {title}"), { title: m.title || "" }),
      m.reflection_questions,
      answers
    );
    var clip = typeof navigator !== "undefined" && navigator.clipboard;
    if (!clip || typeof clip.writeText !== "function") {
      setStatus("[data-module-reflection-status]", label("learnModule.copyUnavailable", "Copy is not available here. Select the text and copy it yourself."));
      return;
    }
    try {
      await clip.writeText(text);
      setStatus("[data-module-reflection-status]", label("learnModule.copied", "Copied. Your answers are still only on this device."));
    } catch (_err) {
      setStatus("[data-module-reflection-status]", label("learnModule.copyUnavailable", "Copy is not available here. Select the text and copy it yourself."));
    }
  }

  async function load() {
    var api = typeof window !== "undefined" ? window.CSLAuthApi : null;
    if (!state.slug) {
      showState("notFound");
      return;
    }
    if (!api || !api.getMemberLearningModule) {
      showState("error");
      return;
    }
    showState("loading");
    var result;
    try {
      result = await api.getMemberLearningModule(state.slug);
    } catch (_err) {
      result = null;
    }
    if (result && result.status === 401) {
      loginRedirect();
      return;
    }
    if (result && result.status === 404) {
      showState("notFound");
      return;
    }
    if (!result || !result.ok || !result.data || !result.data.ok || !result.data.module) {
      showState("error");
      return;
    }
    state.data = result.data;
    state.saved = !!(result.data.member && result.data.member.saved);
    state.progress = (result.data.member && result.data.member.progress) || "not_started";
    render();
    showState("content");
    recordOpened();
  }

  function bindUi() {
    if (!q("[data-learn-module]")) return;
    state.slug = slugFromSearch(window.location && window.location.search);
    var retry = q("[data-module-retry]");
    if (retry) retry.addEventListener("click", load);
    var save = q("[data-module-save]");
    if (save) save.addEventListener("click", toggleSave);
    var complete = q("[data-module-complete]");
    if (complete) complete.addEventListener("click", toggleComplete);
    var print = q("[data-module-print]");
    if (print) print.addEventListener("click", printReflection);
    var copy = q("[data-module-copy]");
    if (copy) copy.addEventListener("click", copyReflection);
    if (typeof MutationObserver === "function") {
      var observer = new MutationObserver(function () {
        render();
      });
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["lang", "data-ui-lang"] });
    }
    load();
  }

  if (typeof document !== "undefined" && typeof window !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", bindUi);
    } else {
      bindUi();
    }
  }

  return {
    SLUG_RE: SLUG_RE,
    MAX_SLUG: MAX_SLUG,
    IFRAME_ALLOW: IFRAME_ALLOW,
    IFRAME_SANDBOX: IFRAME_SANDBOX,
    PERSPECTIVE_TYPES: PERSPECTIVE_TYPES,
    TYPE_LABELS: TYPE_LABELS,
    slugFromSearch: slugFromSearch,
    moduleHref: moduleHref,
    pathwayHref: pathwayHref,
    practiceHref: practiceHref,
    embedUrl: embedUrl,
    watchUrl: watchUrl,
    needsPerspectiveNote: needsPerspectiveNote,
    referenceParts: referenceParts,
    reflectionText: reflectionText,
    hasAnyAnswer: hasAnyAnswer,
    formatDate: formatDate,
    renderWritten: renderWritten,
    getState: function () {
      return state;
    }
  };
});
