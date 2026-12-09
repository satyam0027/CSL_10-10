/**
 * Skippable first-signup onboarding: interests → rule-based suggestions → prefs.
 * Suggests locale/timezone/country from the browser; saves only confirmed values.
 */
(function (root, factory) {
  var api = factory(root && root.CSLAuthApi, root && root.CSLAuthReturn, root && root.CSLOnboardingSuggestions);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CSLOnboarding = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (AuthApi, AuthReturn, Suggestions) {
  function qs(root, sel) {
    return root.querySelector(sel);
  }

  function text(el, value) {
    if (el) el.textContent = value == null ? "" : String(value);
  }

  function setStatus(el, message, tone) {
    if (!el) return;
    text(el, message || "");
    if (tone) el.setAttribute("data-tone", tone);
    else el.removeAttribute("data-tone");
  }

  function resolveContinuePath() {
    var fallback = (AuthReturn && AuthReturn.AUTH_RETURN_FALLBACK) || "/app/";
    if (!AuthReturn || !AuthReturn.getReturnPathFromLocation) return fallback;
    return AuthReturn.getReturnPathFromLocation();
  }

  function goContinue() {
    var dest = resolveContinuePath();
    if (!dest || dest.indexOf("/app/onboarding") === 0) dest = "/app/";
    window.location.assign(dest);
  }

  function suggestLocale() {
    var lang = String((navigator.language || "en")).toLowerCase();
    if (lang.indexOf("hi") === 0) return "hi";
    return "en";
  }

  function suggestTimezone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    } catch (e) {
      return "";
    }
  }

  function suggestCountry(countries) {
    try {
      var locale = Intl.DateTimeFormat().resolvedOptions().locale || "";
      var region = locale.split("-")[1];
      if (region && countries.some(function (c) { return c.code === region; })) {
        return region;
      }
    } catch (e) {
      /* ignore */
    }
    return "";
  }

  function fillSelect(select, options, selected, placeholder) {
    select.innerHTML = "";
    var first = document.createElement("option");
    first.value = "";
    first.textContent = placeholder || "Select";
    select.appendChild(first);
    options.forEach(function (opt) {
      var el = document.createElement("option");
      el.value = opt.value;
      el.textContent = opt.label;
      if (selected && selected === opt.value) el.selected = true;
      select.appendChild(el);
    });
  }

  function renderSuggestions(listEl, emptyEl, interestIds) {
    var items =
      Suggestions && Suggestions.suggestForInterests
        ? Suggestions.suggestForInterests(interestIds)
        : [];
    listEl.innerHTML = "";
    if (!items.length) {
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;
    items.forEach(function (item) {
      var card = document.createElement("article");
      card.className = "ob-card";
      card.innerHTML =
        "<h3></h3><p></p><span class=\"ob-pill\"></span>";
      card.querySelector("h3").textContent = item.title;
      card.querySelector("p").textContent =
        item.kind === "practice"
          ? "Guided practice suggestion"
          : item.kind === "guidance"
            ? "Guidance pathway suggestion"
            : "Learning module suggestion";
      card.querySelector(".ob-pill").textContent = item.status_label;
      listEl.appendChild(card);
    });
  }

  function mount(root) {
    if (!root || root.getAttribute("data-ob-mounted") === "1") return;
    if (!AuthApi) {
      root.innerHTML = "<p class=\"ob-status\" data-tone=\"error\">Onboarding is temporarily unavailable.</p>";
      return;
    }
    root.setAttribute("data-ob-mounted", "1");

    root.innerHTML =
      '<div class="ob-shell">' +
      '<div class="ob-progress" aria-label="Onboarding steps">' +
      '<span data-ob-progress="interests">1. Interests</span>' +
      '<span data-ob-progress="suggestions">2. Suggestions</span>' +
      '<span data-ob-progress="preferences">3. Preferences</span>' +
      "</div>" +
      '<div class="ob-step" data-ob-step="interests">' +
      "<h1>What matters to you right now?</h1>" +
      '<p class="ob-lede">Choose any interests that feel relevant. You can change these later. This is not an assessment.</p>' +
      '<div class="ob-interest-grid" data-ob-interests role="group" aria-label="Interests"></div>' +
      '<div class="ob-actions">' +
      '<button type="button" class="app-btn" data-ob-next-interests>Continue</button>' +
      '<button type="button" class="app-btn app-btn-quiet" data-ob-skip>Skip for now</button>' +
      "</div>" +
      '<p class="ob-status" data-ob-status role="status"></p>' +
      "</div>" +
      '<div class="ob-step" data-ob-step="suggestions" hidden>' +
      "<h1>Suggested for you</h1>" +
      '<p class="ob-lede">Matched from your interests with simple content tags — not AI, and not a diagnosis.</p>' +
      '<div class="ob-suggestions" data-ob-suggestion-list></div>' +
      '<p class="ob-empty" data-ob-suggestion-empty hidden>Select at least one interest to see suggestions, or continue anyway.</p>' +
      '<p class="ob-disclaimer" data-ob-disclaimer></p>' +
      '<div class="ob-actions">' +
      '<button type="button" class="app-btn" data-ob-next-suggestions>Continue</button>' +
      '<button type="button" class="app-btn app-btn-quiet" data-ob-back-interests>Back</button>' +
      '<button type="button" class="app-btn app-btn-quiet" data-ob-skip>Skip for now</button>' +
      "</div>" +
      "</div>" +
      '<div class="ob-step" data-ob-step="preferences" hidden>' +
      "<h1>Confirm your preferences</h1>" +
      '<p class="ob-lede">We suggest values from your browser. Nothing is saved until you confirm.</p>' +
      '<form class="ob-form" data-ob-prefs-form novalidate>' +
      '<div class="field"><label for="ob-country">Country</label>' +
      '<select id="ob-country" name="country_code" required></select>' +
      '<p class="ob-suggest-note" data-ob-country-suggest></p></div>' +
      '<div class="field"><label for="ob-city">City <span class="opt">(optional)</span></label>' +
      '<input id="ob-city" name="city" type="text" maxlength="80" autocomplete="address-level2">' +
      "</div>" +
      '<div class="field"><label for="ob-locale">Language</label>' +
      '<select id="ob-locale" name="locale" required>' +
      '<option value="en">English</option><option value="hi">Hindi</option></select>' +
      '<p class="ob-suggest-note" data-ob-locale-suggest></p></div>' +
      '<div class="field"><label for="ob-timezone">Time zone</label>' +
      '<select id="ob-timezone" name="timezone" required></select>' +
      '<p class="ob-suggest-note" data-ob-timezone-suggest></p></div>' +
      '<div class="ob-actions">' +
      '<button type="submit" class="app-btn">Save and continue</button>' +
      '<button type="button" class="app-btn app-btn-quiet" data-ob-back-suggestions>Back</button>' +
      '<button type="button" class="app-btn app-btn-quiet" data-ob-skip>Skip for now</button>' +
      "</div>" +
      "</form>" +
      '<p class="ob-status" data-ob-pref-status role="status"></p>' +
      "</div>" +
      "</div>";

    var state = {
      interests: [],
      countries: [],
      timezones: [],
      suggested: { locale: suggestLocale(), timezone: suggestTimezone(), country_code: "" }
    };

    var interestGrid = qs(root, "[data-ob-interests]");
    var suggestionList = qs(root, "[data-ob-suggestion-list]");
    var suggestionEmpty = qs(root, "[data-ob-suggestion-empty]");
    var disclaimer = qs(root, "[data-ob-disclaimer]");
    var statusEl = qs(root, "[data-ob-status]");
    var prefStatus = qs(root, "[data-ob-pref-status]");
    var countrySelect = qs(root, "#ob-country");
    var timezoneSelect = qs(root, "#ob-timezone");
    var localeSelect = qs(root, "#ob-locale");
    var cityInput = qs(root, "#ob-city");

    function showStep(name) {
      root.querySelectorAll("[data-ob-step]").forEach(function (step) {
        step.hidden = step.getAttribute("data-ob-step") !== name;
      });
      root.querySelectorAll("[data-ob-progress]").forEach(function (node) {
        if (node.getAttribute("data-ob-progress") === name) {
          node.setAttribute("aria-current", "step");
        } else {
          node.removeAttribute("aria-current");
        }
      });
    }

    function selectedInterests() {
      return Array.prototype.slice
        .call(interestGrid.querySelectorAll('input[type="checkbox"]:checked'))
        .map(function (input) {
          return input.value;
        });
    }

    function paintInterests(list) {
      interestGrid.innerHTML = "";
      list.forEach(function (item) {
        var label = document.createElement("label");
        label.className = "ob-chip";
        label.innerHTML =
          '<input type="checkbox" value="' +
          item.id +
          '"><span></span>';
        label.querySelector("span").textContent = item.label;
        interestGrid.appendChild(label);
      });
    }

    async function skip() {
      setStatus(statusEl, "Skipping…", null);
      setStatus(prefStatus, "Skipping…", null);
      try {
        var result = await AuthApi.postOnboarding({ action: "skip" });
        if (!result.ok) {
          setStatus(statusEl, "Could not skip right now. Please try again.", "error");
          setStatus(prefStatus, "Could not skip right now. Please try again.", "error");
          return;
        }
        goContinue();
      } catch (e) {
        setStatus(statusEl, "Could not skip right now. Please try again.", "error");
      }
    }

    root.querySelectorAll("[data-ob-skip]").forEach(function (btn) {
      btn.addEventListener("click", skip);
    });

    qs(root, "[data-ob-next-interests]").addEventListener("click", function () {
      state.interests = selectedInterests();
      renderSuggestions(suggestionList, suggestionEmpty, state.interests);
      showStep("suggestions");
    });

    qs(root, "[data-ob-next-suggestions]").addEventListener("click", function () {
      showStep("preferences");
    });

    qs(root, "[data-ob-back-interests]").addEventListener("click", function () {
      showStep("interests");
    });

    qs(root, "[data-ob-back-suggestions]").addEventListener("click", function () {
      showStep("suggestions");
    });

    qs(root, "[data-ob-prefs-form]").addEventListener("submit", function (event) {
      event.preventDefault();
      var country = countrySelect.value;
      var locale = localeSelect.value;
      var timezone = timezoneSelect.value;
      var city = String(cityInput.value || "").trim();
      if (!country || !locale || !timezone) {
        setStatus(prefStatus, "Confirm country, language and time zone to continue.", "error");
        return;
      }
      setStatus(prefStatus, "Saving…", null);
      AuthApi.postOnboarding({
        action: "complete",
        interests: state.interests,
        preferences: {
          country_code: country,
          locale: locale,
          timezone: timezone,
          city: city
        }
      })
        .then(function (result) {
          if (!result.ok) {
            setStatus(prefStatus, "Could not save preferences. Please try again.", "error");
            return;
          }
          if (locale === "hi" || locale === "en") {
            try {
              window.localStorage && window.localStorage.setItem("csl-app-lang", locale);
            } catch (e) {
              /* ignore — UI lang only; no private data */
            }
          }
          goContinue();
        })
        .catch(function () {
          setStatus(prefStatus, "Could not save preferences. Please try again.", "error");
        });
    });

    AuthApi.getOnboarding()
      .then(function (result) {
        if (!result.ok) {
          if (result.status === 401) {
            window.location.assign(
              (AuthReturn && AuthReturn.withReturnParam
                ? AuthReturn.withReturnParam("/app/login/", "/app/onboarding/")
                : "/app/login/?return=%2Fapp%2Fonboarding%2F")
            );
            return;
          }
          setStatus(statusEl, "Could not load onboarding.", "error");
          return;
        }

        if (result.data.onboarding && !result.data.onboarding.needs_onboarding) {
          goContinue();
          return;
        }

        var interests = result.data.interests || (Suggestions && Suggestions.INTERESTS) || [];
        paintInterests(interests);
        text(disclaimer, result.data.disclaimer || (Suggestions && Suggestions.DISCLAIMER) || "");

        state.countries = result.data.countries || [];
        state.timezones = result.data.timezones || [];
        state.suggested.country_code = suggestCountry(state.countries);

        var profile = result.data.profile || {};
        var selectedCountry = profile.country_code || state.suggested.country_code || "";
        var selectedTz = profile.timezone || state.suggested.timezone || "";
        var selectedLocale = profile.locale || state.suggested.locale || "en";

        fillSelect(
          countrySelect,
          state.countries.map(function (c) {
            return { value: c.code, label: c.name };
          }),
          selectedCountry,
          "Select country"
        );
        fillSelect(
          timezoneSelect,
          state.timezones.map(function (tz) {
            return { value: tz, label: tz.replace(/_/g, " ") };
          }),
          selectedTz,
          "Select time zone"
        );
        localeSelect.value = selectedLocale;
        if (profile.city) cityInput.value = profile.city;

        text(
          qs(root, "[data-ob-country-suggest]"),
          state.suggested.country_code
            ? "Suggested: " + state.suggested.country_code + " — change if this is not right."
            : "Choose the country you want saved."
        );
        text(
          qs(root, "[data-ob-locale-suggest]"),
          "Suggested language: " + (state.suggested.locale === "hi" ? "Hindi" : "English") + "."
        );
        text(
          qs(root, "[data-ob-timezone-suggest]"),
          state.suggested.timezone
            ? "Suggested time zone: " + state.suggested.timezone.replace(/_/g, " ") + "."
            : "Choose your time zone."
        );

        showStep("interests");
      })
      .catch(function () {
        setStatus(statusEl, "Could not load onboarding.", "error");
      });
  }

  function mountAll(scope) {
    var doc = scope || (typeof document !== "undefined" ? document : null);
    if (!doc) return;
    var nodes = doc.querySelectorAll("[data-onboarding-root]");
    for (var i = 0; i < nodes.length; i += 1) mount(nodes[i]);
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", function () {
        mountAll(document);
      });
    } else {
      mountAll(document);
    }
  }

  return { mount: mount, mountAll: mountAll };
});
