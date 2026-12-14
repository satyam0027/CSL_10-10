/**
 * Life Reset Check-in history. Reads /api/checkin/history and /api/checkin/compare only.
 * Members only; nothing is stored in the browser. Text is set with textContent.
 */
(function () {
  "use strict";

  var root = document.querySelector("[data-history]");
  if (!root) return;

  var statusEl = document.querySelector("[data-history-status]");
  var captionEl = root.querySelector("[data-history-caption]");
  var retakeEl = root.querySelector("[data-history-retake]");
  var listEl = root.querySelector("[data-history-list]");
  var comparePanel = root.querySelector("[data-history-compare-panel]");
  var selA = root.querySelector("[data-compare-a]");
  var selB = root.querySelector("[data-compare-b]");
  var goBtn = root.querySelector("[data-compare-go]");
  var compareOut = root.querySelector("[data-compare-result]");

  function withDeviceHeader(headers) {
    try {
      var auth = window.CSLAuthApi;
      var id = auth && auth.getOrCreateDeviceId ? auth.getOrCreateDeviceId() : "";
      if (id) headers["x-csl-device-id"] = id;
    } catch (_e) {
      /* continue without */
    }
    return headers;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function setStatus(text) {
    if (!statusEl) return;
    statusEl.textContent = text || "";
    statusEl.hidden = !text;
  }

  async function getJson(url) {
    var response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      headers: withDeviceHeader({ Accept: "application/json" })
    });
    var body = await response.json().catch(function () {
      return {};
    });
    return { status: response.status, ok: response.ok && body && body.ok, body: body || {} };
  }

  function domainLine(d) {
    if (d.status !== "scored") return d.name + ": not enough answers";
    return d.name + ": " + d.score_label + " out of " + d.score_max + " (" + d.band_label + ")";
  }

  function renderAttempt(item, index) {
    var li = el("li", "checkin-result-block checkin-history-item");
    var title = el("h3", null, item.completed_label || "Completed check-in");
    li.appendChild(title);
    if (index === 0) li.appendChild(el("p", "checkin-result-caption", "Most recent"));
    var ul = el("ul", "checkin-history-domains");
    (item.domains || []).forEach(function (d) {
      ul.appendChild(el("li", null, domainLine(d)));
    });
    li.appendChild(ul);
    if (item.questions_version) {
      li.appendChild(el("p", "checkin-result-caption", "Question set: " + item.questions_version));
    }
    li.appendChild(el("p", null, item.report && item.report.label ? item.report.label : ""));
    var link = el("a", "app-btn app-btn-quiet", "Open this result");
    link.href = item.result_href;
    li.appendChild(link);
    return li;
  }

  function optionLabel(item) {
    return item.completed_label || item.attempt_id;
  }

  function fillSelect(select, attempts, selectedIndex) {
    select.textContent = "";
    attempts.forEach(function (item, i) {
      var opt = document.createElement("option");
      opt.value = item.attempt_id;
      opt.textContent = optionLabel(item) + (i === 0 ? " (most recent)" : "");
      select.appendChild(opt);
    });
    select.selectedIndex = Math.min(selectedIndex, attempts.length - 1);
  }

  function renderCompare(body) {
    compareOut.textContent = "";
    compareOut.appendChild(el("p", null, body.message || ""));
    if (!body.comparable) return;
    var ul = el("ul", "checkin-history-domains");
    (body.differences || []).forEach(function (d) {
      ul.appendChild(el("li", null, d.text));
    });
    compareOut.appendChild(ul);
    compareOut.appendChild(el("p", "checkin-result-caption", body.caption || ""));
  }

  async function runCompare() {
    compareOut.textContent = "";
    var a = selA.value;
    var b = selB.value;
    if (!a || !b || a === b) {
      compareOut.textContent = "Please choose two different check-ins.";
      return;
    }
    compareOut.textContent = "Comparing…";
    try {
      var r = await getJson(
        "/api/checkin/compare?a=" + encodeURIComponent(a) + "&b=" + encodeURIComponent(b)
      );
      if (!r.ok) {
        compareOut.textContent = "We could not compare those two check-ins.";
        return;
      }
      renderCompare(r.body);
    } catch (_err) {
      compareOut.textContent = "We could not compare those two check-ins. Please try again.";
    }
  }

  function showSignedOut() {
    setStatus("");
    root.hidden = true;
    var box = el("div", "checkin-result-block");
    box.appendChild(
      el("p", null, "Sign in to see your saved check-ins. Check-ins taken without an account are not kept as a history.")
    );
    var link = el("a", "app-btn", "Sign in");
    link.href = "/app/login/";
    box.appendChild(link);
    statusEl.parentNode.insertBefore(box, statusEl.nextSibling);
  }

  // Check-ins with a paid report: drives the warning in the delete confirmation.
  var paidReports = [];

  // Same download route and ownership check as the result page (signed link).
  async function downloadReport(attemptId, button) {
    button.disabled = true;
    setDataStatus("Opening your report…");
    try {
      var response = await fetch(
        "/api/checkin/report/" + encodeURIComponent(attemptId) + "?action=download",
        {
          method: "GET",
          credentials: "same-origin",
          headers: withDeviceHeader({ Accept: "application/json" })
        }
      );
      var body = await response.json().catch(function () {
        return {};
      });
      if (!response.ok || !body.ok || !body.download_url) {
        setDataStatus("The report is not available to download right now.");
        button.disabled = false;
        return;
      }
      setDataStatus("");
      window.location.href = body.download_url;
    } catch (_err) {
      setDataStatus("We could not open the report. Please try again.");
    }
    button.disabled = false;
  }

  // The warning shows only when a paid report exists; the button only for reports
  // that are ready to download.
  function renderPaidWarning() {
    var wrap = root.querySelector("[data-delete-paid]");
    var box = root.querySelector("[data-delete-paid-downloads]");
    if (!wrap) return;
    wrap.hidden = paidReports.length === 0;
    if (!box) return;
    box.textContent = "";
    var ready = paidReports.filter(function (p) {
      return p.downloadable;
    });
    ready.forEach(function (p) {
      var label = "Download my report first";
      if (ready.length > 1 && p.completed_label) label += " (" + p.completed_label + ")";
      var btn = el("button", "app-btn app-btn-quiet", label);
      btn.type = "button";
      btn.addEventListener("click", function () {
        downloadReport(p.attempt_id, btn);
      });
      box.appendChild(btn);
    });
  }

  async function load() {
    setStatus("Loading your check-ins…");
    var r;
    try {
      r = await getJson("/api/checkin/history");
    } catch (_err) {
      setStatus("We could not load your check-ins. Please try again.");
      return;
    }
    if (r.status === 401) return showSignedOut();
    if (!r.ok) {
      setStatus("We could not load your check-ins. Please try again.");
      return;
    }
    var data = r.body;
    setStatus("");
    root.hidden = false;
    captionEl.textContent = data.caption || "";

    var retake = data.retake || {};
    if (retake.can_start_new === false && retake.next_available_label) {
      retakeEl.textContent =
        "A new check-in opens on " + retake.next_available_label + ". Your latest result is below.";
    } else {
      retakeEl.textContent = "";
    }

    paidReports = data.paid_reports || [];
    renderPaidWarning();

    listEl.textContent = "";
    var attempts = data.attempts || [];
    if (!attempts.length) {
      listEl.appendChild(el("li", null, "No completed check-ins yet."));
      return;
    }
    attempts.forEach(function (item, i) {
      listEl.appendChild(renderAttempt(item, i));
    });

    if (attempts.length >= 2) {
      fillSelect(selA, attempts, 1);
      fillSelect(selB, attempts, 0);
      comparePanel.hidden = false;
      goBtn.addEventListener("click", runCompare);
    }
  }

  // ---- Your data: download and delete (each behind a confirmation step) ----
  var dataStatus = root.querySelector("[data-data-status]");
  var csrfToken = "";

  function setDataStatus(text) {
    if (dataStatus) dataStatus.textContent = text || "";
  }

  function toggle(node, show) {
    if (node) node.hidden = !show;
  }

  function q(name) {
    return root.querySelector("[" + name + "]");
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

  async function downloadData() {
    setDataStatus("Preparing your file…");
    try {
      var response = await fetch("/api/checkin/mydata", {
        method: "GET",
        credentials: "same-origin",
        headers: withDeviceHeader({ Accept: "application/json" })
      });
      if (!response.ok) {
        setDataStatus("We could not prepare your file. Please try again.");
        return;
      }
      var blob = await response.blob();
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      link.href = url;
      link.download = "curesoullife-checkin-data.json";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 1000);
      setDataStatus("Your file has been downloaded.");
    } catch (_err) {
      setDataStatus("We could not prepare your file. Please try again.");
    }
  }

  async function deleteData() {
    var word = q("data-delete-word");
    if (!word || String(word.value || "").trim() !== "DELETE") {
      setDataStatus("Please type DELETE to confirm.");
      return;
    }
    setDataStatus("Deleting…");
    try {
      var token = await ensureCsrf();
      var response = await fetch("/api/checkin/mydata", {
        method: "POST",
        credentials: "same-origin",
        headers: withDeviceHeader({
          Accept: "application/json",
          "Content-Type": "application/json",
          "x-csrf-token": token
        }),
        body: JSON.stringify({ action: "delete", confirm: "DELETE" })
      });
      var body = await response.json().catch(function () {
        return {};
      });
      if (!response.ok || !body.ok) {
        setDataStatus("We could not delete your data. Nothing was lost; please try again.");
        return;
      }
      word.value = "";
      toggle(q("data-delete-confirm"), false);
      toggle(q("data-delete-step1"), true);
      setDataStatus("Your check-in data has been deleted.");
      load().then(function () {
        setDataStatus("Your check-in data has been deleted.");
      });
    } catch (_err) {
      setDataStatus("We could not delete your data. Please try again.");
    }
  }

  function wire(name, handler) {
    var node = q(name);
    if (node) node.addEventListener("click", handler);
  }

  wire("data-download-open", function () {
    toggle(q("data-download-step1"), false);
    toggle(q("data-download-confirm"), true);
    setDataStatus("");
  });
  wire("data-download-cancel", function () {
    toggle(q("data-download-confirm"), false);
    toggle(q("data-download-step1"), true);
  });
  wire("data-download-go", function () {
    toggle(q("data-download-confirm"), false);
    toggle(q("data-download-step1"), true);
    downloadData();
  });
  wire("data-delete-open", function () {
    toggle(q("data-delete-step1"), false);
    toggle(q("data-delete-confirm"), true);
    setDataStatus("");
  });
  wire("data-delete-cancel", function () {
    toggle(q("data-delete-confirm"), false);
    toggle(q("data-delete-step1"), true);
  });
  wire("data-delete-go", deleteData);

  load();
})();
