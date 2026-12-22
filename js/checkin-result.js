/**
 * Free Life Reset Check-in result. Loads /api/checkin/result/:id only.
 */
(function () {
  "use strict";

  var root = document.querySelector("[data-checkin-result]");
  if (!root) return;
  var page = root.closest("main") || document;

  // Send the same opaque device id sign-in uses, so a signed-in member is
  // recognised (and the guest attempt can attach to the account).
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

  function sleep(ms) {
    return new Promise(function (resolve) {
      window.setTimeout(resolve, ms);
    });
  }

  // Ask the server whether this attempt has a paid order (entitlement is granted
  // in the same step as "paid"). Errors count as "not yet".
  async function fetchPaymentStatus() {
    try {
      var response = await fetch(
        "/api/checkout/status?attempt_id=" + encodeURIComponent(attemptIdFromPath()),
        {
          method: "GET",
          credentials: "same-origin",
          headers: withDeviceHeader({ Accept: "application/json" })
        }
      );
      var body = await response.json().catch(function () {
        return {};
      });
      return response.ok && body && body.ok ? body : null;
    } catch (_err) {
      return null;
    }
  }

  async function checkPaidOnce() {
    var status = await fetchPaymentStatus();
    return !!(status && status.payment_status === "paid");
  }

  /** Poll for up to `maxMs` (default 20s). Resolves "paid" or "timeout". */
  async function pollPaid(maxMs) {
    var deadline = Date.now() + (maxMs || 20000);
    while (Date.now() < deadline) {
      if (await checkPaidOnce()) return "paid";
      await sleep(1500);
    }
    return "timeout";
  }

  // Re-read the result and redraw the report card (Generate / Download) without
  // a manual reload. Falls back to a full reload only if the refresh itself fails.
  async function afterPaid(message) {
    var ok = await load(true);
    if (!ok) {
      window.location.reload();
      return;
    }
    var m = els.report && els.report.querySelector("[data-report-msg]");
    if (m && message && !m.textContent) m.textContent = message;
  }

  var pendingPollActive = false;
  // Card says "preparing": check back for up to 20s and redraw when it is ready.
  async function pollUntilReportReady() {
    if (pendingPollActive) return;
    pendingPollActive = true;
    try {
      var deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        await sleep(2000);
        var status = await fetchPaymentStatus();
        if (status && (status.report_ready || status.job_status === "ready" ||
            status.job_status === "failed")) {
          await load(true);
          return;
        }
      }
    } finally {
      pendingPollActive = false;
    }
  }

  function attemptIdFromPath() {
    var parts = window.location.pathname.split("/").filter(Boolean);
    var idx = parts.indexOf("result");
    if (idx >= 0 && parts[idx + 1] && parts[idx + 1] !== "index.html") {
      return parts[idx + 1];
    }
    var q = new URLSearchParams(window.location.search);
    return q.get("id") || "";
  }

  var els = {
    status: page.querySelector("[data-result-status]"),
    caption: root.querySelector("[data-result-caption]"),
    domains: root.querySelector("[data-result-domains]"),
    observations: root.querySelector("[data-result-observations]"),
    resources: root.querySelector("[data-result-resources]"),
    safety: root.querySelector("[data-result-safety]"),
    report: root.querySelector("[data-result-report]"),
    save: root.querySelector("[data-result-save]"),
    continueBtn: root.querySelector("[data-result-continue]"),
    learn: root.querySelector("[data-result-learn]")
  };

  var MODULE_HREF_RE = /^\/app\/learn\/module\/\?m=[A-Za-z0-9%_-]+$/;
  var LEARN_AREAS = ["thinking", "emotional", "rest", "relationships", "intention", "decisions"];

  function learnLabel(key, fallback) {
    var el = els.learn && els.learn.querySelector('[data-result-learn-i18n] [data-i18n="' + key + '"]');
    var text = el && el.textContent ? el.textContent.trim() : "";
    return text || fallback;
  }

  function uiLang() {
    var lang = document.documentElement.getAttribute("data-ui-lang") || document.documentElement.getAttribute("lang") || "en";
    return lang.indexOf("hi") === 0 ? "hi" : "en";
  }

  // "Learn more about this area": only the area name explains why, never the answers.
  function renderLearnMore(learnMore) {
    if (!els.learn) return;
    var list = els.learn.querySelector("[data-result-learn-list]");
    var because = els.learn.querySelector("[data-result-learn-because]");
    if (list) list.textContent = "";
    var modules = (learnMore && Array.isArray(learnMore.modules) ? learnMore.modules : []).filter(function (m) {
      return m && m.title && MODULE_HREF_RE.test(String(m.href || ""));
    });
    var area = learnMore && learnMore.area ? learnMore.area : {};
    if (!list || !modules.length || LEARN_AREAS.indexOf(area.key) === -1) {
      els.learn.hidden = true;
      return;
    }
    var areaLabel = learnLabel("checkinLearn.area." + area.key, area.name || area.key);
    var areaText = uiLang() === "hi" ? areaLabel : area.name || areaLabel;
    if (because) {
      because.textContent = learnLabel("checkinLearn.because", "Because you looked at: {area}").replace("{area}", areaText);
    }
    modules.slice(0, 3).forEach(function (m) {
      var li = document.createElement("li");
      var a = document.createElement("a");
      a.className = "checkin-learn-card";
      a.href = m.href;
      var title = document.createElement("span");
      title.className = "checkin-learn-title";
      title.setAttribute("lang", m.language === "hi" ? "hi" : "en");
      title.textContent = m.title;
      a.appendChild(title);
      var bits = [];
      var domain = m.knowledge_domain || null;
      if (domain) {
        var domainTitle = uiLang() === "hi" && domain.title_hi ? domain.title_hi : domain.title_en;
        if (domainTitle) bits.push(domainTitle);
      }
      if (m.estimated_minutes) bits.push(learnLabel("learn.minutes", "{n} min").replace("{n}", String(m.estimated_minutes)));
      bits.push(learnLabel("contentLang." + (m.language === "hi" ? "hi" : "en"), m.language === "hi" ? "Hindi" : "English"));
      var meta = document.createElement("span");
      meta.className = "checkin-learn-meta";
      meta.textContent = bits.join(" · ");
      a.appendChild(meta);
      li.appendChild(a);
      list.appendChild(li);
    });
    els.learn.hidden = false;
  }

  function setStatus(msg) {
    if (els.status) els.status.textContent = msg || "";
  }

  // Small grey diagnostics line. The server only sends `debug` when APP_ENV=test,
  // so in production nothing is ever drawn. Yes/no facts only - no ids or cookies.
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

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatOneDecimal(value) {
    if (value == null || value === "") return null;
    var n = Number(value);
    if (!Number.isFinite(n)) return null;
    return n.toFixed(1);
  }

  function renderDomains(domains) {
    if (!els.domains) return;
    els.domains.innerHTML = "";
    (domains || []).forEach(function (d) {
      var article = document.createElement("article");
      article.className = "checkin-result-domain";
      var scoreHtml;
      var bandHtml = "";
      if (d.status === "insufficient" || d.score_display == null) {
        // Show "Insufficient responses" once; explanation stays in meaning.
        scoreHtml =
          '<p class="checkin-result-score-insufficient">Insufficient responses</p>';
      } else {
        var label =
          d.score_label ||
          formatOneDecimal(d.score_display) ||
          String(d.score_display);
        scoreHtml =
          '<p class="checkin-result-score"><span class="checkin-result-score-num">' +
          escapeHtml(label) +
          '</span><span class="checkin-result-score-max"> / ' +
          escapeHtml(String(d.score_max || 15)) +
          "</span></p>";
        if (d.band_label) {
          bandHtml =
            '<p class="checkin-result-band">' + escapeHtml(d.band_label) + "</p>";
        }
      }
      var meaningHtml = d.meaning
        ? '<p class="checkin-result-meaning">' + escapeHtml(d.meaning) + "</p>"
        : "";
      article.innerHTML =
        "<h3>" + escapeHtml(d.name) + "</h3>" + scoreHtml + bandHtml + meaningHtml;
      els.domains.appendChild(article);
    });
  }

  function renderList(container, items, emptyText, mapFn) {
    if (!container) return;
    container.innerHTML = "";
    if (!items || !items.length) {
      var p = document.createElement("p");
      p.className = "checkin-result-empty";
      p.textContent = emptyText;
      container.appendChild(p);
      return;
    }
    var ul = document.createElement("ul");
    ul.className = "checkin-result-list";
    items.forEach(function (item) {
      ul.appendChild(mapFn(item));
    });
    container.appendChild(ul);
  }

  function render(result) {
    if (els.caption) els.caption.textContent = result.caption || "";
    if (els.safety) els.safety.textContent = result.safety_message || "";
    renderDomains(result.domains);

    renderList(
      els.observations,
      result.observations,
      "No additional observations for this check-in.",
      function (obs) {
        var li = document.createElement("li");
        li.textContent = obs.text;
        return li;
      }
    );

    renderLearnMore(result.learn_more);

    renderList(
      els.resources,
      result.recommendations,
      "Free practices will appear here when published.",
      function (rec) {
        var li = document.createElement("li");
        if (rec && rec.href && rec.available !== false) {
          var a = document.createElement("a");
          a.href = rec.href;
          a.textContent = rec.title;
          li.appendChild(a);
        } else {
          var label = document.createElement("span");
          label.textContent = (rec && rec.title) || "No longer available";
          li.appendChild(label);
        }
        if (rec && rec.summary) {
          var s = document.createElement("p");
          s.className = "checkin-result-resource-summary";
          s.textContent = rec.summary;
          li.appendChild(s);
        }
        return li;
      }
    );

    if (els.report) {
      var offer = result.report_offer || {};
      var detailed = offer.detailed || {};
      var price = offer.price_label ? " (" + offer.price_label + ")" : "";
      var attemptId = result.attempt_id || attemptIdFromPath();

      async function csrfHeaders() {
        var headers = withDeviceHeader({
          Accept: "application/json",
          "Content-Type": "application/json"
        });
        try {
          var csrfRes = await fetch("/api/csrf", {
            method: "GET",
            credentials: "same-origin"
          });
          var csrfData = await csrfRes.json().catch(function () {
            return {};
          });
          var token =
            (csrfData &&
              (csrfData.csrf_token ||
                (csrfData.data && csrfData.data.csrf_token))) ||
            "";
          if (token) headers["x-csrf-token"] = token;
        } catch (_e) {
          /* continue */
        }
        return headers;
      }

      function bindReportActions(container) {
        var genBtn = container.querySelector("[data-report-generate]");
        var dlBtn = container.querySelector("[data-report-download]");
        var msg = container.querySelector("[data-report-msg]");
        function setMsg(t) {
          if (msg) msg.textContent = t || "";
        }
        if (genBtn) {
          genBtn.addEventListener("click", async function () {
            genBtn.disabled = true;
            setMsg("Preparing your report…");
            try {
              var headers = await csrfHeaders();
              var response = await fetch(
                "/api/checkin/report/" + encodeURIComponent(attemptId),
                {
                  method: "POST",
                  credentials: "same-origin",
                  headers: headers,
                  body: JSON.stringify({ attempt_id: attemptId })
                }
              );
              var data = await response.json().catch(function () {
                return {};
              });
              if (!response.ok || !data.ok) {
                if (response.status === 402) {
                  setMsg("A purchase is required to unlock the detailed report.");
                } else {
                  setMsg("Could not prepare the report. Please try again.");
                }
                genBtn.disabled = false;
                return;
              }
              if (data.download_url) {
                setMsg("Report ready.");
                window.location.href = data.download_url;
              } else {
                setMsg("Report saved. Use Download when ready.");
              }
            } catch (_err) {
              setMsg("Could not prepare the report. Please try again.");
              genBtn.disabled = false;
            }
          });
        }
        if (dlBtn) {
          dlBtn.addEventListener("click", async function () {
            dlBtn.disabled = true;
            setMsg("Opening download…");
            try {
              var response = await fetch(
                "/api/checkin/report/" +
                  encodeURIComponent(attemptId) +
                  "?action=download",
                {
                  method: "GET",
                  credentials: "same-origin",
                  headers: withDeviceHeader({ Accept: "application/json" })
                }
              );
              var data = await response.json().catch(function () {
                return {};
              });
              if (!response.ok || !data.ok || !data.download_url) {
                setMsg("Download is not available yet.");
                dlBtn.disabled = false;
                return;
              }
              window.location.href = data.download_url;
              dlBtn.disabled = false;
              setMsg("");
            } catch (_err) {
              setMsg("Could not open the download.");
              dlBtn.disabled = false;
            }
          });
        }
      }

      var payment = offer.payment || {};
      var paymentStatus = payment.payment_status || "";

      function loadRazorpayScript() {
        return new Promise(function (resolve, reject) {
          if (window.Razorpay) {
            resolve(window.Razorpay);
            return;
          }
          var existing = document.querySelector(
            'script[data-csl-razorpay="1"]'
          );
          if (existing) {
            existing.addEventListener("load", function () {
              resolve(window.Razorpay);
            });
            existing.addEventListener("error", reject);
            return;
          }
          var s = document.createElement("script");
          s.src = "https://checkout.razorpay.com/v1/checkout.js";
          s.async = true;
          s.setAttribute("data-csl-razorpay", "1");
          s.onload = function () {
            resolve(window.Razorpay);
          };
          s.onerror = reject;
          document.head.appendChild(s);
        });
      }

      function bindCheckout(container) {
        var buyBtn = container.querySelector("[data-report-buy]");
        var msg = container.querySelector("[data-report-msg]");
        function setMsg(t) {
          if (msg) msg.textContent = t || "";
        }
        if (!buyBtn) return;
        buyBtn.addEventListener("click", async function () {
          buyBtn.disabled = true;
          setMsg("Starting checkout…");
          try {
            var headers = await csrfHeaders();
            var response = await fetch("/api/checkout/create", {
              method: "POST",
              credentials: "same-origin",
              headers: headers,
              body: JSON.stringify({ attempt_id: attemptId })
            });
            var data = await response.json().catch(function () {
              return {};
            });
            if (response.status === 401) {
              setMsg("Sign in to buy the detailed report.");
              buyBtn.disabled = false;
              return;
            }
            if (!response.ok || !data.ok) {
              if (data.error === "live_key_forbidden") {
                setMsg("Checkout is not available with this configuration.");
              } else if (data.error === "checkout_closed") {
                setMsg("Checkout is not open yet.");
              } else {
                setMsg("Could not start checkout. Please try again.");
              }
              buyBtn.disabled = false;
              return;
            }
            if (data.already_paid) {
              setMsg("Payment received. Preparing your report…");
              window.location.reload();
              return;
            }
            var RazorpayCtor = await loadRazorpayScript();
            // "none" -> "paid" (success handler ran) or "failed" (payment.failed).
            // Razorpay also fires ondismiss AFTER a success, so it must not
            // overwrite the success message or re-enable the Buy button.
            var outcome = "none";
            var rzp = new RazorpayCtor({
              key: data.key_id,
              amount: data.amount_paise,
              currency: data.currency || "INR",
              name: "CureSoulLife",
              description: "Life Reset detailed report",
              order_id: data.razorpay_order_id,
              handler: function (resp) {
                outcome = "paid";
                onPaymentSuccess(resp || {});
              },
              modal: {
                ondismiss: function () {
                  if (outcome === "paid") return;
                  if (outcome === "failed") {
                    buyBtn.disabled = false;
                    return;
                  }
                  buyBtn.disabled = false;
                  setMsg(
                    "Checkout closed. No access was granted. If you did pay, this page updates when the payment is confirmed."
                  );
                  // One quiet check in case the payment went through as the popup closed.
                  checkPaidOnce().then(function (paid) {
                    if (paid) afterPaid("Payment confirmed.");
                  });
                }
              }
            });

            async function onPaymentSuccess(resp) {
              try {
                if (rzp && typeof rzp.close === "function") rzp.close();
              } catch (_closeErr) {
                /* already closed */
              }
              buyBtn.disabled = true;
              setMsg("Payment received. Confirming…");
              var confirmed = false;
              try {
                var confirmHeaders = await csrfHeaders();
                var confirmRes = await fetch("/api/checkout/confirm", {
                  method: "POST",
                  credentials: "same-origin",
                  headers: confirmHeaders,
                  body: JSON.stringify({
                    order_id: data.order_id,
                    razorpay_order_id: resp.razorpay_order_id,
                    razorpay_payment_id: resp.razorpay_payment_id,
                    razorpay_signature: resp.razorpay_signature
                  })
                });
                var confirmData = await confirmRes.json().catch(function () {
                  return {};
                });
                confirmed =
                  confirmRes.ok && confirmData.ok && confirmData.payment_status === "paid";
              } catch (_confirmErr) {
                confirmed = false;
              }
              if (!confirmed) {
                // Confirm failed or is still pending: the webhook may have recorded it.
                setMsg("Payment received. Waiting for confirmation…");
                var polled = await pollPaid(20000);
                if (polled !== "paid") {
                  showSlowConfirmation(data.order_id);
                  return;
                }
              }
              afterPaid("Payment confirmed.");
            }

            function showSlowConfirmation() {
              setMsg(
                "Your payment was received by Razorpay, but confirmation is taking longer than usual. Nothing is lost and you will not be charged twice. Please check again in a minute."
              );
              var again = document.createElement("button");
              again.type = "button";
              again.className = "app-btn app-btn-quiet";
              again.textContent = "Check again";
              again.addEventListener("click", async function () {
                again.disabled = true;
                setMsg("Checking…");
                var paid = await checkPaidOnce();
                if (paid) {
                  afterPaid("Payment confirmed.");
                } else {
                  again.disabled = false;
                  setMsg("Still waiting for confirmation. Please try again shortly.");
                }
              });
              if (msg && msg.parentNode) msg.parentNode.appendChild(again);
            }

            rzp.on("payment.failed", async function () {
              if (outcome === "paid") return;
              outcome = "failed";
              try {
                var failHeaders = await csrfHeaders();
                await fetch("/api/checkout/fail", {
                  method: "POST",
                  credentials: "same-origin",
                  headers: failHeaders,
                  body: JSON.stringify({ order_id: data.order_id })
                });
              } catch (_e) {
                /* ignore */
              }
              setMsg("Payment failed. No access was granted and nothing was unlocked. You can try again.");
              buyBtn.disabled = false;
            });
            rzp.open();
          } catch (_err) {
            setMsg("Could not open checkout. Please try again.");
            buyBtn.disabled = false;
          }
        });
      }

      if (detailed.download_available || payment.report_ready) {
        els.report.innerHTML =
          "<h2>Detailed report</h2>" +
          "<p>Your personalised report is ready. The download link expires quickly for privacy.</p>" +
          '<p class="app-pill">Success</p>' +
          '<button type="button" class="app-btn" data-report-download>Download report</button>' +
          '<p class="checkin-result-empty" data-report-msg></p>';
        bindReportActions(els.report);
      } else if (
        paymentStatus === "paid" &&
        payment.job_status !== "queued" &&
        payment.job_status !== "running"
      ) {
        // Paid, entitlement active, PDF not built (or its job failed): let the member generate it.
        els.report.innerHTML =
          "<h2>Detailed report</h2>" +
          "<p>Payment received. Your detailed report is unlocked for this check-in.</p>" +
          '<p class="app-pill">Unlocked</p>' +
          '<button type="button" class="app-btn" data-report-generate>Generate report</button>' +
          '<p class="checkin-result-empty" data-report-msg></p>';
        bindReportActions(els.report);
      } else if (paymentStatus === "paid" || payment.job_status === "queued" || payment.job_status === "running") {
        els.report.innerHTML =
          "<h2>Detailed report</h2>" +
          "<p>Payment received. Your report is being prepared. This page will update when it is ready. Buying is never compulsory for a new check-in later.</p>" +
          '<p class="app-pill">Pending</p>' +
          '<p class="checkin-result-empty" data-report-msg>Preparing your PDF…</p>';
        pollUntilReportReady();
      } else if (paymentStatus === "failed") {
        els.report.innerHTML =
          "<h2>Optional detailed report</h2>" +
          "<p>Payment did not complete" +
          escapeHtml(price) +
          ". You can try again. Buying is never compulsory.</p>" +
          '<p class="app-pill">Failed</p>' +
          '<button type="button" class="app-btn" data-report-buy>Try again</button>' +
          '<p class="checkin-result-empty" data-report-msg></p>';
        bindCheckout(els.report);
      } else if (detailed.can_generate) {
        els.report.innerHTML =
          "<h2>Detailed report</h2>" +
          "<p>A longer written report based on your answers" +
          escapeHtml(price) +
          ". Generated once and stored privately.</p>" +
          '<button type="button" class="app-btn" data-report-generate>Generate PDF</button>' +
          '<p class="checkin-result-empty" data-report-msg></p>';
        bindReportActions(els.report);
      } else if (offer.available || offer.checkout_enabled) {
        els.report.innerHTML =
          "<h2>Optional detailed report</h2>" +
          "<p>A longer written report is available" +
          escapeHtml(price) +
          ". Sign in to buy. Each check-in attempt needs its own purchase. Buying is never compulsory.</p>" +
          '<button type="button" class="app-btn" data-report-buy>Buy detailed report</button>' +
          '<p class="checkin-result-empty" data-report-msg></p>';
        bindCheckout(els.report);
      } else {
        els.report.innerHTML =
          "<h2>Optional detailed report</h2>" +
          "<p>A longer written report" +
          escapeHtml(price) +
          " is coming soon. Buying is never compulsory.</p>" +
          '<p class="app-pill app-pill-soon">Coming soon</p>';
      }
    }

    if (els.save) {
      if (result.save_prompt && result.save_prompt.signed_in) {
        els.save.innerHTML =
          "<p>This result is linked to your account when you are signed in.</p>";
      } else {
        els.save.innerHTML =
          "<p>Visitors can see this result without login. Sign up free to save it to your account.</p>" +
          '<div class="checkin-result-save-actions">' +
          '<a class="app-btn" href="' +
          escapeHtml((result.save_prompt && result.save_prompt.register_href) || "/app/register/") +
          '">Join free</a>' +
          '<a class="app-btn app-btn-quiet" href="' +
          escapeHtml((result.save_prompt && result.save_prompt.login_href) || "/app/login/") +
          '">Sign in</a>' +
          "</div>";
      }
    }

    if (els.continueBtn) {
      els.continueBtn.href = result.continue_href || "/app/";
    }
  }

  async function load(quiet) {
    var id = attemptIdFromPath();
    // Even with no id in the address we ask the server, so a test environment can
    // say why (reason: invalid_attempt_id) instead of a bare "not found".
    if (!quiet) setStatus("Loading your result…");
    try {
      var response = await fetch("/api/checkin/result/" + encodeURIComponent(id || "missing"), {
        method: "GET",
        credentials: "same-origin",
        headers: withDeviceHeader({ Accept: "application/json" })
      });
      var data = await response.json().catch(function () {
        return {};
      });
      if (!response.ok || !data.ok || !data.result) {
        if (quiet) return false;
        if (response.status === 403) {
          setStatus("You do not have access to this result.");
        } else if (response.status === 404) {
          setStatus("Result not found.");
        } else {
          setStatus("Could not load this result. Please try again.");
        }
        showDebug(data && data.debug);
        return false;
      }
      setStatus("");
      render(data.result);
      root.removeAttribute("hidden");
      return true;
    } catch (_err) {
      if (!quiet) setStatus("Could not load this result. Please try again.");
      return false;
    }
  }

  load();
})();
