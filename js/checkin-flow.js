/**
 * Life Reset Check-in answer flow (Step 3).
 * Talks only to /api/checkin/session. No scores shown. No direct DB access.
 */
(function () {
  "use strict";

  var root = document.querySelector("[data-checkin-flow]");
  if (!root) return;

  var csrfToken = "";
  var state = {
    catalog: null,
    attempt: null,
    retake: null,
    index: 0,
    busy: false,
    finishing: false
  };

  var els = {
    status: root.querySelector("[data-checkin-status]"),
    progress: root.querySelector("[data-checkin-progress]"),
    progressLabel: root.querySelector("[data-checkin-progress-label]"),
    domain: root.querySelector("[data-checkin-domain]"),
    helper: root.querySelector("[data-checkin-helper]"),
    prompt: root.querySelector("[data-checkin-prompt]"),
    options: root.querySelector("[data-checkin-options]"),
    back: root.querySelector("[data-checkin-back]"),
    skip: root.querySelector("[data-checkin-skip]"),
    start: root.querySelector("[data-checkin-start]"),
    startOver: root.querySelector("[data-checkin-start-over]"),
    startNew: root.querySelector("[data-checkin-start-new]"),
    viewResult: root.querySelector("[data-checkin-view-result]"),
    completed: root.querySelector("[data-checkin-completed]"),
    completedCopy: root.querySelector("[data-checkin-completed-copy]"),
    retakeMsg: root.querySelector("[data-checkin-retake-msg]"),
    panel: root.querySelector("[data-checkin-panel]"),
    intro: root.querySelector("[data-checkin-intro]"),
    done: root.querySelector("[data-checkin-done]")
  };

  function setStatus(msg) {
    if (els.status) els.status.textContent = msg || "";
  }

  // Small grey diagnostics line under the message. The server only sends `debug`
  // when APP_ENV=test, so nothing is drawn in production. Yes/no facts only.
  function showDebug(debug) {
    if (!els.status || !els.status.parentNode) return;
    var line = els.status.parentNode.querySelector("[data-checkin-debug]");
    if (!debug || typeof debug !== "object") {
      if (line && line.parentNode) line.parentNode.removeChild(line);
      return;
    }
    if (!line) {
      line = document.createElement("p");
      line.className = "checkin-debug";
      line.setAttribute("data-checkin-debug", "");
      els.status.parentNode.insertBefore(line, els.status.nextSibling);
    }
    function yn(v) {
      return v ? "yes" : "no";
    }
    line.textContent =
      "reason: " + String(debug.reason || "unknown") +
      " · signedIn: " + yn(debug.signedIn) +
      " · hasGuestCookie: " + yn(debug.hasGuestCookie) +
      " · attemptFound: " + yn(debug.attemptFound) +
      " · hasScore: " + yn(debug.hasScore);
  }

  function setRetakeMsg(msg) {
    if (els.retakeMsg) els.retakeMsg.textContent = msg || "";
  }

  function hideAllScreens() {
    if (els.intro) els.intro.hidden = true;
    if (els.panel) els.panel.hidden = true;
    if (els.done) els.done.hidden = true;
    if (els.completed) els.completed.hidden = true;
  }

  function formatCompletedDate(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    try {
      return d.toLocaleDateString("en-IN", {
        year: "numeric",
        month: "long",
        day: "numeric"
      });
    } catch (_e) {
      return String(iso).slice(0, 10);
    }
  }

  async function ensureCsrf() {
    if (csrfToken) return csrfToken;
    var response = await fetch("/api/csrf", {
      method: "GET",
      credentials: "same-origin",
      headers: { Accept: "application/json" }
    });
    var data = await response.json().catch(function () {
      return {};
    });
    csrfToken = (data && (data.csrf_token || (data.data && data.data.csrf_token))) || "";
    return csrfToken;
  }

  // Same opaque per-tab device id the sign-in uses. Without it the server cannot
  // tell a signed-in member from a visitor, so the check-in would stay a guest one.
  function withDeviceHeader(headers) {
    try {
      var auth = window.CSLAuthApi;
      var id = auth && auth.getOrCreateDeviceId ? auth.getOrCreateDeviceId() : "";
      if (id) headers["x-csl-device-id"] = id;
    } catch (_e) {
      /* continue as before */
    }
    return headers;
  }

  async function api(method, body) {
    var headers = withDeviceHeader({ Accept: "application/json" });
    var opts = { method: method, credentials: "same-origin", headers: headers };
    if (method === "POST") {
      var token = await ensureCsrf();
      headers["Content-Type"] = "application/json";
      headers["x-csrf-token"] = token;
      opts.body = JSON.stringify(body || {});
    }
    var response = await fetch("/api/checkin/session", opts);
    if (response.status === 403 && method === "POST") {
      csrfToken = "";
      token = await ensureCsrf();
      headers["x-csrf-token"] = token;
      response = await fetch("/api/checkin/session", opts);
    }
    var data = await response.json().catch(function () {
      return { ok: false, error: "bad_response" };
    });
    return { status: response.status, data: data };
  }

  function responseMap() {
    var map = {};
    var list = (state.attempt && state.attempt.responses) || [];
    list.forEach(function (r) {
      map[r.question_number] = r;
    });
    return map;
  }

  function currentQuestion() {
    if (!state.catalog || !state.catalog.questions) return null;
    return state.catalog.questions[state.index] || null;
  }

  function renderProgress() {
    var total = (state.catalog && state.catalog.questions.length) || 33;
    var n = state.index + 1;
    var pct = Math.round((n / total) * 100);
    if (els.progress) {
      els.progress.style.width = pct + "%";
      els.progress.setAttribute("aria-valuenow", String(n));
      els.progress.setAttribute("aria-valuemax", String(total));
    }
    if (els.progressLabel) {
      els.progressLabel.textContent = "Question " + n + " of " + total;
    }
  }

  function showCompleted(attempt, retake) {
    hideAllScreens();
    state.attempt = attempt || state.attempt;
    state.retake = retake || null;
    state.catalog = null;
    if (!els.completed) return;

    var dateLabel = formatCompletedDate(state.attempt && state.attempt.completed_at);
    if (els.completedCopy) {
      els.completedCopy.textContent = dateLabel
        ? "You completed this on " + dateLabel + "."
        : "You completed this check-in.";
    }
    if (els.viewResult && state.attempt && state.attempt.id) {
      els.viewResult.href =
        "/app/assessment/result/" + encodeURIComponent(state.attempt.id) + "/";
    }
    setRetakeMsg("");
    if (retake && !retake.can_start_new && retake.next_available_label) {
      setRetakeMsg(
        "You can start a new check-in from " + retake.next_available_label + "."
      );
      if (els.startNew) els.startNew.disabled = true;
    } else if (els.startNew) {
      els.startNew.disabled = false;
    }
    els.completed.hidden = false;
  }

  function renderQuestion() {
    var q = currentQuestion();
    if (!q) {
      showDone();
      return;
    }
    hideAllScreens();
    if (els.panel) els.panel.hidden = false;

    renderProgress();
    if (els.domain) els.domain.textContent = q.domain_name || "";
    if (els.helper) {
      els.helper.textContent = q.helper || state.catalog.shared_prompt || "";
      els.helper.hidden = !els.helper.textContent;
    }
    if (els.prompt) els.prompt.textContent = q.prompt;

    var answers = responseMap();
    var existing = answers[q.number];
    els.options.innerHTML = "";
    q.options.forEach(function (opt) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "checkin-option";
      btn.textContent = opt.label;
      btn.setAttribute("data-value", opt.value);
      if (existing && !existing.is_skipped && existing.option_value === opt.value) {
        btn.classList.add("is-selected");
        btn.setAttribute("aria-pressed", "true");
      } else {
        btn.setAttribute("aria-pressed", "false");
      }
      btn.addEventListener("click", function () {
        choose(opt.value);
      });
      els.options.appendChild(btn);
    });

    if (els.back) els.back.disabled = state.index <= 0 || state.busy;
    if (els.skip) els.skip.disabled = state.busy;
  }

  async function showDone() {
    hideAllScreens();
    if (els.done) {
      els.done.hidden = false;
      els.done.focus && els.done.focus();
    }
    setStatus("Saving your check-in…");
    // Every answer must be stored before scoring starts.
    var drained = await flushSaves();
    if (!drained) {
      setStatus(
        "We could not save your answers. Please check your connection and reload this page to continue."
      );
      return;
    }
    var scored = await api("POST", { action: "complete" });
    // Same attempt id the result API looks up; guest cookie is unchanged by complete.
    var attemptId =
      (scored.data && scored.data.attempt_id) ||
      (state.attempt && state.attempt.id) ||
      "";
    if (scored.data && scored.data.ok && attemptId) {
      window.location.href =
        "/app/assessment/result/" + encodeURIComponent(attemptId) + "/";
      return;
    }
    showDebug(scored.data && scored.data.debug);
    setStatus("Questions saved. Your free result will be ready shortly.");
  }

  // ---- Background saving -------------------------------------------------
  // The screen moves on immediately; answers are sent one at a time, in order,
  // by a small queue. A failed save is retried with a short, calm message.
  var saveQueue = [];
  var saving = false;
  var saveStuck = false;
  var RETRY_DELAYS_MS = [600, 1500, 3000, 5000];

  function sleep(ms) {
    return new Promise(function (resolve) {
      window.setTimeout(resolve, ms);
    });
  }

  function isFatalSaveError(res) {
    if (!res || !res.data) return false;
    var s = res.status;
    return s === 400 || s === 404 || s === 410;
  }

  async function sendWithRetry(item) {
    var attempt = 0;
    while (true) {
      var res = null;
      try {
        res = await api("POST", item);
      } catch (_err) {
        res = null;
      }
      if (res && res.data && res.data.ok) {
        if (saveStuck) {
          saveStuck = false;
          setStatus("");
        }
        return true;
      }
      if (isFatalSaveError(res)) {
        saveStuck = true;
        setStatus(
          "This check-in can no longer be saved here. Please reload the page to continue."
        );
        return false;
      }
      saveStuck = true;
      setStatus("Couldn’t save your last answer. Retrying…");
      await sleep(RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)]);
      attempt += 1;
    }
  }

  async function pumpSaves() {
    if (saving) return;
    saving = true;
    try {
      while (saveQueue.length) {
        var ok = await sendWithRetry(saveQueue[0]);
        if (!ok) {
          saveQueue = [];
          break;
        }
        saveQueue.shift();
      }
    } finally {
      saving = false;
    }
  }

  function enqueueSave(item) {
    saveQueue.push(item);
    pumpSaves();
  }

  /** Resolves true when every queued save has reached the server. */
  async function flushSaves() {
    while (saving || saveQueue.length) {
      await sleep(120);
      if (!saving && !saveQueue.length) break;
    }
    return !saveStuck;
  }

  window.addEventListener("beforeunload", function (e) {
    if (saving || saveQueue.length) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  function setLocalAnswer(questionNumber, value, skipped) {
    if (!state.attempt) state.attempt = { responses: [] };
    var list = state.attempt.responses || (state.attempt.responses = []);
    var found = null;
    list.forEach(function (r) {
      if (r.question_number === questionNumber) found = r;
    });
    if (!found) {
      found = { question_number: questionNumber };
      list.push(found);
    }
    found.option_value = skipped ? null : value;
    found.is_skipped = !!skipped;
  }

  function answerAndAdvance(value, skipped) {
    if (state.busy || state.finishing) return;
    var q = currentQuestion();
    if (!q) return;
    var last = state.index >= state.catalog.questions.length - 1;
    var nextIndex = last ? state.index : state.index + 1;
    var nextQ = state.catalog.questions[nextIndex];

    setLocalAnswer(q.number, value, skipped);
    var item = {
      action: "answer",
      question_number: q.number,
      skipped: !!skipped,
      current_question_number: (nextQ && nextQ.number) || q.number
    };
    if (!skipped) item.option_value = value;
    enqueueSave(item);

    if (last) {
      state.finishing = true;
      showDone();
      return;
    }
    state.index = nextIndex;
    renderQuestion();
  }

  function choose(value) {
    answerAndAdvance(value, false);
  }

  function skip() {
    answerAndAdvance(null, true);
  }

  function goBack() {
    if (state.busy || state.finishing || state.index <= 0) return;
    state.index -= 1;
    var q = currentQuestion();
    if (!q) return;
    enqueueSave({ action: "goto", question_number: q.number });
    renderQuestion();
  }

  function applyInProgress(payload) {
    state.catalog = payload.catalog;
    state.attempt = payload.attempt;
    state.retake = null;
    state.finishing = false;
    var current = (payload.attempt && payload.attempt.current_question_number) || 1;
    var idx = 0;
    (payload.catalog.questions || []).forEach(function (q, i) {
      if (q.number === current) idx = i;
    });
    state.index = idx;
    renderQuestion();
  }

  function handleSessionPayload(payload, status) {
    if (!payload) return false;
    if (payload.session_kind === "completed" || (payload.attempt && payload.attempt.status === "completed")) {
      showCompleted(payload.attempt, payload.retake || null);
      return true;
    }
    if (payload.error === "already_completed" || payload.error === "retake_too_early") {
      showCompleted(payload.attempt, payload.retake || null);
      if (payload.error === "retake_too_early" && payload.retake && payload.retake.next_available_label) {
        setRetakeMsg(
          "You can start a new check-in from " + payload.retake.next_available_label + "."
        );
      }
      return true;
    }
    if (payload.ok && payload.attempt && payload.catalog && payload.attempt.status === "in_progress") {
      applyInProgress(payload);
      return true;
    }
    if (status === 409 && payload.attempt && payload.attempt.status === "completed") {
      showCompleted(payload.attempt, payload.retake || null);
      return true;
    }
    return false;
  }

  async function startOrResume() {
    if (state.busy) return;
    state.busy = true;
    setStatus("Loading…");
    var existing = await api("GET");
    if (existing.data && existing.data.ok && existing.data.attempt) {
      handleSessionPayload(existing.data, existing.status);
      state.busy = false;
      setStatus("");
      return;
    }
    var started = await api("POST", { action: "start", locale: "en" });
    state.busy = false;
    if (handleSessionPayload(started.data, started.status)) {
      setStatus("");
      return;
    }
    if (!started.data || !started.data.ok) {
      showDebug(started.data && started.data.debug);
      var err = (started.data && started.data.error) || "unavailable";
      if (err === "questionnaire_unavailable") {
        setStatus(
          "The check-in questions are not available yet. Module status stays Coming Soon until the full flow is confirmed."
        );
      } else {
        setStatus("Could not start the check-in. Please try again later.");
      }
      return;
    }
    setStatus("");
  }

  async function startNew() {
    if (state.busy) return;
    state.busy = true;
    setRetakeMsg("");
    setStatus("Starting a new check-in…");
    var res = await api("POST", { action: "start_new", locale: "en" });
    state.busy = false;
    if (handleSessionPayload(res.data, res.status)) {
      setStatus("");
      return;
    }
    if (res.data && res.data.error === "retake_too_early") {
      showCompleted(res.data.attempt, res.data.retake);
      setStatus("");
      return;
    }
    setStatus("Could not start a new check-in. Please try again.");
  }

  async function startOver() {
    if (state.busy) return;
    var ok = window.confirm(
      "Start over? Your current answers will be closed and you will begin a new check-in from question 1."
    );
    if (!ok) return;
    state.busy = true;
    setStatus("Starting over…");
    await flushSaves();
    var res = await api("POST", { action: "start_over", locale: "en" });
    state.busy = false;
    if (handleSessionPayload(res.data, res.status)) {
      setStatus("");
      return;
    }
    setStatus("Could not start over. Please try again.");
  }

  if (els.start) els.start.addEventListener("click", startOrResume);
  if (els.back) els.back.addEventListener("click", goBack);
  if (els.skip) els.skip.addEventListener("click", skip);
  if (els.startOver) els.startOver.addEventListener("click", startOver);
  if (els.startNew) els.startNew.addEventListener("click", startNew);

  // Quiet resume for unfinished attempts only — never reopen a completed check-in as Q33.
  api("GET").then(function (res) {
    if (res.data && !res.data.ok) showDebug(res.data.debug);
    if (!res.data || !res.data.ok || !res.data.attempt) return;
    if (res.data.session_kind === "completed" || res.data.attempt.status === "completed") {
      showCompleted(res.data.attempt, res.data.retake || null);
      return;
    }
    if (res.data.attempt.status === "in_progress" && res.data.catalog) {
      applyInProgress(res.data);
    }
  });
})();
