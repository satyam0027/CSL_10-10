/**
 * Member experts, free booking and My Appointments (Part 8 Step 3).
 * Every value from the server is written with textContent. A price is shown
 * only when the server sends one. No appointment id or form answer is sent to
 * analytics.
 */
(function (root) {
  var AuthApi = root.CSLAuthApi;
  if (!AuthApi || !root.document) return;

  function $(sel, scope) {
    return (scope || root.document).querySelector(sel);
  }

  function t(key, fallback) {
    if (root.CSLAppI18n && typeof root.CSLAppI18n.t === "function") {
      var value = root.CSLAppI18n.t(key);
      if (value) return value;
    }
    return fallback;
  }

  function el(tag, text, className) {
    var node = root.document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
  }

  function browserZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    } catch (_err) {
      return "";
    }
  }

  function requestKey() {
    var bytes = new Uint8Array(18);
    if (root.crypto && root.crypto.getRandomValues) root.crypto.getRandomValues(bytes);
    else for (var i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    var out = "";
    for (var j = 0; j < bytes.length; j += 1) out += (bytes[j] % 36).toString(36);
    return "bk" + out + Date.now().toString(36);
  }

  function whenText(local) {
    if (!local) return "";
    return local.date + " " + local.time + " (" + local.zone + ")";
  }

  function mountExperts() {
    var rootEl = $("[data-member-experts]");
    if (!rootEl) return;
    var status = $("[data-experts-status]", rootEl);
    var live = $("[data-experts-live]", rootEl);
    var soon = $("[data-experts-soon]", rootEl);

    AuthApi.getMe().then(function (me) {
      if (!me || !me.ok || !me.data || !me.data.signed_in) {
        status.textContent = t("appointments.signIn", "Sign in to see experts and book a free session.");
        return null;
      }
      return AuthApi.memberExpertsGet({});
    }).then(function (res) {
      if (!res) return;
      var body = (res && res.data) || {};
      if (!res.ok || !body.ok) {
        status.textContent = body.message || t("appointments.loadFail", "Experts could not be loaded. Please try again.");
        return;
      }
      if (!body.experts || !body.experts.length) {
        soon.hidden = false;
        live.hidden = true;
        return;
      }
      soon.hidden = true;
      live.hidden = false;
      live.textContent = "";
      body.experts.forEach(function (expert) {
        var card = el("article", null, "app-access-card");
        card.appendChild(el("h2", expert.display_name));
        if (expert.professional_title) card.appendChild(el("p", expert.professional_title));
        (expert.services || []).forEach(function (svc) {
          var block = el("div", null, "app-panel");
          block.appendChild(el("h3", svc.title));
          block.appendChild(el("p", svc.duration_minutes + " " + t("appointments.minutes", "min")));
          if (svc.is_free) block.appendChild(el("p", t("appointments.free", "Free")));
          else if (svc.fee_label) block.appendChild(el("p", svc.fee_label));
          if (svc.bookable) {
            var link = el("a", t("appointments.bookFree", "Book free session"), "app-btn");
            link.href = "/app/experts/book/?service=" + encodeURIComponent(svc.id);
            block.appendChild(link);
          } else if (svc.paid_note) {
            block.appendChild(el("p", t("appointments.paidSoon", "Paid booking opens soon"), "app-note"));
          }
          card.appendChild(block);
        });
        live.appendChild(card);
      });
    });
  }

  function mountBook() {
    var rootEl = $("[data-member-book]");
    if (!rootEl) return;
    var status = $("[data-book-status]", rootEl);
    var serviceId = new URLSearchParams(root.location.search).get("service") || "";
    var chosen = "";
    var key = requestKey();
    var daysBox = $("[data-book-days]", rootEl);
    var slotsBox = $("[data-book-slots]", rootEl);
    var form = $("[data-book-form]", rootEl);
    var confirmBox = $("[data-book-confirm]", rootEl);

    function say(text) {
      status.textContent = text || "";
    }

    AuthApi.memberExpertsGet({ view: "service", service: serviceId }).then(function (res) {
      var body = (res && res.data) || {};
      if (!res || !res.ok || !body.ok) {
        say(res && res.status === 401 ? t("appointments.signIn", "Sign in to see experts and book a free session.") : (body.message || t("appointments.notFound", "That record was not found.")));
        form.hidden = true;
        return;
      }
      $("[data-book-title]", rootEl).textContent = body.service.title;
      $("[data-book-expert]", rootEl).textContent = body.service.expert.display_name;
      if (!body.service.bookable) {
        say(body.service.paid_note || t("appointments.paidSoon", "Paid booking opens soon"));
        form.hidden = true;
        return;
      }
      return AuthApi.memberExpertsGet({ view: "slots", service: serviceId, tz: browserZone() });
    }).then(function (res) {
      if (!res) return;
      var body = (res && res.data) || {};
      if (!res.ok || !body.ok) {
        say(body.message || t("appointments.loadFail", "Times could not be loaded. Please try again."));
        return;
      }
      var byDay = {};
      (body.slots || []).forEach(function (slot) {
        var day = slot.member_local && slot.member_local.date;
        if (!day) return;
        (byDay[day] = byDay[day] || []).push(slot);
      });
      var days = Object.keys(byDay).sort();
      if (!days.length) {
        say(t("appointments.noSlots", "No free times are open in the booking window."));
        return;
      }
      days.forEach(function (day) {
        var btn = el("button", day, "app-btn app-btn-quiet");
        btn.type = "button";
        btn.addEventListener("click", function () {
          slotsBox.textContent = "";
          chosen = "";
          byDay[day].forEach(function (slot) {
            var slotBtn = el("button", whenText(slot.member_local), "app-btn");
            slotBtn.type = "button";
            slotBtn.setAttribute("aria-pressed", "false");
            slotBtn.addEventListener("click", function () {
              chosen = slot.starts_at;
              Array.prototype.forEach.call(slotsBox.querySelectorAll("button"), function (other) {
                other.setAttribute("aria-pressed", other === slotBtn ? "true" : "false");
              });
              say(t("appointments.timeChosen", "Time chosen. Complete the form and confirm."));
            });
            slotsBox.appendChild(slotBtn);
          });
        });
        daysBox.appendChild(btn);
      });
    });

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (!chosen) {
        say(t("appointments.chooseTime", "Choose a day and a time first."));
        return;
      }
      var terms = form.querySelector('[name="booking_terms"]');
      var emergency = form.querySelector('[name="emergency_notice"]');
      if (!terms.checked || !emergency.checked) {
        say(t("appointments.needConsent", "Please confirm the booking terms and the emergency notice."));
        return;
      }
      var flags = [];
      Array.prototype.forEach.call(form.querySelectorAll('[name="safety_flags"]:checked'), function (box) {
        flags.push(box.value);
      });
      say(t("appointments.booking", "Booking…"));
      AuthApi.memberAppointmentsBook({
        service_id: serviceId,
        starts_at: chosen,
        request_key: key,
        member_timezone: browserZone(),
        consents: { booking_terms: true, emergency_notice: true },
        intake: {
          preferred_language: form.querySelector('[name="preferred_language"]').value,
          purpose: form.querySelector('[name="purpose"]').value,
          experience_level: form.querySelector('[name="experience_level"]').value,
          safety_flags: flags
        }
      }).then(function (res) {
        var body = (res && res.data) || {};
        if (!res || !res.ok || !body.ok) {
          say(body.message || t("appointments.bookFail", "The booking could not be completed. Please try again."));
          return;
        }
        form.hidden = true;
        confirmBox.hidden = false;
        var appt = body.appointment || {};
        $("[data-confirm-code]", confirmBox).textContent = appt.display_code || "";
        $("[data-confirm-when]", confirmBox).textContent =
          whenText(appt.member_local) + " · " + t("appointments.expertTime", "Expert") + " " + whenText(appt.expert_local);
        var link = $("[data-confirm-link]", confirmBox);
        if (link && appt.id) link.href = "/app/appointments/detail/?id=" + encodeURIComponent(appt.id);
        say(t("appointments.confirmed", "Your session is confirmed."));
      });
    });
  }

  function mountList() {
    var rootEl = $("[data-member-appointments]");
    if (!rootEl) return;
    var status = $("[data-appointments-status]", rootEl);
    AuthApi.memberAppointmentsGet({}).then(function (res) {
      var body = (res && res.data) || {};
      if (!res || !res.ok || !body.ok) {
        status.textContent = res && res.status === 401 ? t("appointments.signIn", "Sign in to see experts and book a free session.") : (body.message || t("appointments.loadFail", "Appointments could not be loaded. Please try again."));
        return;
      }
      function fill(sel, rows, emptyKey, emptyText) {
        var box = $(sel, rootEl);
        box.textContent = "";
        if (!rows.length) {
          box.appendChild(el("p", t(emptyKey, emptyText), "app-note"));
          return;
        }
        rows.forEach(function (row) {
          var item = el("article", null, "app-panel");
          item.appendChild(el("h3", row.service_title || t("appointments.session", "Session")));
          item.appendChild(el("p", row.expert_name || ""));
          item.appendChild(el("p", whenText(row.member_local)));
          item.appendChild(el("p", row.display_code || ""));
          item.appendChild(el("p", row.status || ""));
          var link = el("a", t("appointments.view", "View"), "app-btn app-btn-quiet");
          link.href = "/app/appointments/detail/?id=" + encodeURIComponent(row.id);
          item.appendChild(link);
          box.appendChild(item);
        });
      }
      fill("[data-appointments-upcoming]", body.upcoming || [], "appointments.noUpcoming", "No upcoming sessions.");
      fill("[data-appointments-past]", body.past || [], "appointments.noPast", "No past sessions.");
    });
  }

  function mountDetail() {
    var rootEl = $("[data-member-appointment]");
    if (!rootEl) return;
    var status = $("[data-detail-status]", rootEl);
    var id = new URLSearchParams(root.location.search).get("id") || "";
    AuthApi.memberAppointmentsGet({ id: id }).then(function (res) {
      var body = (res && res.data) || {};
      if (!res || !res.ok || !body.ok) {
        status.textContent = res && res.status === 401 ? t("appointments.signIn", "Sign in to see experts and book a free session.") : (body.message || t("appointments.notFound", "That record was not found."));
        return;
      }
      var appt = body.appointment;
      $("[data-detail-code]", rootEl).textContent = appt.display_code || "";
      $("[data-detail-status-text]", rootEl).textContent = appt.status || "";
      $("[data-detail-expert]", rootEl).textContent = appt.expert_name || "";
      $("[data-detail-service]", rootEl).textContent = appt.service_title || "";
      $("[data-detail-member-when]", rootEl).textContent = whenText(appt.member_local);
      $("[data-detail-expert-when]", rootEl).textContent = whenText(appt.expert_local);
      $("[data-detail-change]", rootEl).textContent = body.change_note || "";
      var meet = $("[data-detail-meet]", rootEl);
      if (appt.meeting_url) {
        meet.hidden = false;
        meet.href = appt.meeting_url;
        meet.textContent = t("appointments.join", "Join session");
      }
    });
  }

  function whenI18nReady(done) {
    var tries = 0;
    (function tick() {
      if (root.CSLAppI18n && root.CSLAppI18n.t("appointments.mine")) {
        done();
        return;
      }
      tries += 1;
      if (tries > 40) {
        done();
        return;
      }
      root.setTimeout(tick, 50);
    })();
  }

  function boot() {
    whenI18nReady(function () {
      mountExperts();
      mountBook();
      mountList();
      mountDetail();
    });
  }

  if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", boot);
  else boot();

  root.document.querySelectorAll("[data-app-lang]").forEach(function (select) {
    select.addEventListener("change", function () {
      root.location.reload();
    });
  });
})(typeof globalThis !== "undefined" ? globalThis : this);
