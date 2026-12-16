/**
 * Shared register / login / forgot / reset / logout UI.
 * Calls CSLAuthApi.signUp | signIn | signOut | resetPassword only.
 */
(function (root, factory) {
  var api = factory(
    root && root.CSLAuthApi,
    root && root.CSLAuthReturn,
    root && root.CSLAnalytics
  );
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CSLAuthForms = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (AuthApi, AuthReturn, Analytics) {
  function qs(root, sel) {
    return root.querySelector(sel);
  }

  function qsa(root, sel) {
    return Array.prototype.slice.call(root.querySelectorAll(sel));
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

  function setInvalid(field, invalid, message) {
    if (!field) return;
    field.classList.toggle("is-invalid", !!invalid);
    var err = field.querySelector(".field-error");
    if (err) {
      text(err, message || "");
      err.hidden = !invalid;
    }
  }

  function href(base, path) {
    var b = String(base || "");
    if (!b.endsWith("/")) b += "/";
    return b + String(path || "").replace(/^\//, "");
  }

  function resolveDestination() {
    var fallback = (AuthReturn && AuthReturn.AUTH_RETURN_FALLBACK) || "/app/";
    if (!AuthReturn) return fallback;
    return AuthReturn.getReturnPathFromLocation
      ? AuthReturn.getReturnPathFromLocation()
      : AuthReturn.sanitizeReturnPath(null, fallback);
  }

  function safePostAuthPath(destination) {
    var raw = String(destination || "/app/");
    var safePath =
      AuthReturn && AuthReturn.sanitizeReturnPath
        ? AuthReturn.sanitizeReturnPath(raw)
        : "/app/";
    if (!safePath || safePath.charAt(0) !== "/" || safePath.charAt(1) === "/") {
      safePath = "/app/";
    }
    return safePath;
  }

  function goAfterAuth(destination) {
    var raw = String(destination || "/app/");
    var pathOnly = raw.split("?")[0].split("#")[0];
    var safePath = safePostAuthPath(raw);

    if (pathOnly === "/app/onboarding" || pathOnly === "/app/onboarding/") {
      var nested = "/app/";
      try {
        var parsed = new URL(raw, "https://curesoullife.org");
        nested =
          AuthReturn && AuthReturn.sanitizeReturnPath
            ? AuthReturn.sanitizeReturnPath(parsed.searchParams.get("return"))
            : "/app/";
      } catch (e) {
        nested = "/app/";
      }
      window.location.assign(
        "/app/onboarding/?return=" + encodeURIComponent(nested)
      );
      return;
    }

    window.location.assign(safePath);
  }

  function readRecoveryParams() {
    var out = { code: "", token_hash: "", type: "" };
    try {
      var search = new URLSearchParams(window.location.search || "");
      out.code = search.get("code") || "";
      out.token_hash = search.get("token_hash") || search.get("token") || "";
      out.type = search.get("type") || "";
      var hash = String(window.location.hash || "").replace(/^#/, "");
      if (hash) {
        var hp = new URLSearchParams(hash);
        if (!out.code) out.code = hp.get("code") || "";
        if (!out.token_hash) {
          out.token_hash = hp.get("token_hash") || hp.get("access_token") || "";
        }
        if (!out.type) out.type = hp.get("type") || "";
      }
    } catch (e) {
      /* ignore */
    }
    return out;
  }

  var EYE_SHOW =
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">' +
    '<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' +
    '<circle cx="12" cy="12" r="2.6" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
    "</svg>";
  var EYE_HIDE =
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">' +
    '<path d="M3 3l18 18M9.5 9.7A2.7 2.7 0 0 0 12 14.6M14.4 14.2A2.7 2.7 0 0 0 9.9 9.7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' +
    '<path d="M4.2 7.4C2.9 8.8 2.2 10.3 2.2 10.3s3.5 6.5 9.8 6.5c1.4 0 2.7-.3 3.8-.7M19.7 15.2c1.1-1.2 2.1-2.7 2.1-2.7S18.3 6 12 6c-.8 0-1.5.1-2.2.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
    "</svg>";

  function passwordFieldControl(id, name, autocomplete) {
    return (
      '<div class="auth-password-wrap">' +
      '<input id="' +
      id +
      '" name="' +
      name +
      '" type="password" autocomplete="' +
      autocomplete +
      '" minlength="8" maxlength="200" required>' +
      '<button type="button" class="auth-password-toggle" data-password-toggle aria-label="Show password" aria-pressed="false">' +
      '<span class="auth-password-icon-show" aria-hidden="true">' +
      EYE_SHOW +
      "</span>" +
      '<span class="auth-password-icon-hide" aria-hidden="true" hidden>' +
      EYE_HIDE +
      "</span>" +
      "</button></div>"
    );
  }

  function bindPasswordToggles(scope) {
    qsa(scope, "[data-password-toggle]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var wrap = btn.closest(".auth-password-wrap");
        var input = wrap && wrap.querySelector("input");
        if (!input) return;
        var show = input.type === "password";
        input.type = show ? "text" : "password";
        btn.setAttribute("aria-pressed", show ? "true" : "false");
        btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
        var iconShow = qs(btn, ".auth-password-icon-show");
        var iconHide = qs(btn, ".auth-password-icon-hide");
        if (iconShow) iconShow.hidden = show;
        if (iconHide) iconHide.hidden = !show;
      });
    });
  }

  function mapApiError(data) {
    if (!data) return "Something went wrong. Please try again.";
    if (data.error === "validation") {
      if (data.field === "password") return data.message || "Password must be at least 8 characters.";
      if (data.field === "name") return "Enter your full name.";
      if (data.field === "consent") return "Accept the required notices to continue.";
      return data.message || "Please check the highlighted fields.";
    }
    if (data.error === "invalid_credentials") {
      return data.message || "Email or password is incorrect.";
    }
    if (data.error === "invalid_code") {
      return data.message || "That code is incorrect or no longer valid.";
    }
    if (data.error === "code_expired") {
      return data.message || "That code has expired. Request a new one.";
    }
    if (data.error === "otp_disabled") {
      return data.message || "Email code sign-in is not enabled.";
    }
    if (data.error === "existing_email") {
      return data.message || "This email already has an account.";
    }
    if (data.error === "email_unconfirmed") {
      return data.message || "Confirm your email before signing in.";
    }
    if (data.error === "invalid_reset" || data.error === "reset_failed") {
      return data.message || "This reset link is invalid or has expired.";
    }
    if (data.error === "rate_limited") return "Too many attempts. Please wait and try again.";
    if (data.error === "suspended") {
      var support = data.support || {};
      return (support.message || "This account is suspended.") +
        (support.email ? " Contact " + support.email + "." : "");
    }
    if (data.error === "csrf") return "Please refresh the page and try again.";
    if (data.error === "auth_unavailable") return "Sign-in is temporarily unavailable.";
    if (data.error === "sign_in_failed") {
      return data.message || "Sign-in could not finish. Please try again or contact support.";
    }
    if (data.message) return data.message;
    return "Something went wrong. Please try again.";
  }

  function buildMarkup(options) {
    var mode = options.mode;
    var terms = options.termsHref;
    var privacy = options.privacyHref;
    var help = options.helpHref;
    var loginHref = options.loginHref;
    var registerHref = options.registerHref;
    var forgotHref = options.forgotHref;
    var btnClass = options.buttonClass || "btn btn-primary";
    var quietClass = options.quietButtonClass || "btn btn-secondary";

    if (mode === "forgot") {
      return (
        '<div class="auth-shell">' +
        '<h1 class="auth-title">Reset your password</h1>' +
        '<p class="auth-lede">Enter the email for your member account. If it matches an account, we will send reset instructions.</p>' +
        '<form class="auth-form c-form" data-auth-form="forgot" novalidate>' +
        '<div class="field" data-field="email">' +
        '<label for="auth-email">Email</label>' +
        '<input id="auth-email" name="email" type="email" autocomplete="email" maxlength="200" required>' +
        '<p class="field-error" hidden></p></div>' +
        '<div class="auth-actions">' +
        '<button type="submit" class="' + btnClass + '">Send reset link</button>' +
        "</div>" +
        '<p class="auth-status" data-auth-status role="status" tabindex="-1"></p>' +
        "</form>" +
        '<div class="auth-secondary-links">' +
        '<a href="' + loginHref + '">Back to sign in</a>' +
        '<a href="' + help + '">Get Help</a>' +
        "</div></div>"
      );
    }

    if (mode === "reset") {
      return (
        '<div class="auth-shell">' +
        '<h1 class="auth-title">Choose a new password</h1>' +
        '<p class="auth-lede">Use at least 8 characters. You will be signed in after a successful reset.</p>' +
        '<form class="auth-form c-form" data-auth-form="reset" novalidate>' +
        '<div class="field" data-field="password">' +
        '<label for="auth-password">New password</label>' +
        passwordFieldControl("auth-password", "password", "new-password") +
        '<p class="field-error" hidden></p></div>' +
        '<div class="field" data-field="password_confirm">' +
        '<label for="auth-password-confirm">Confirm password</label>' +
        passwordFieldControl("auth-password-confirm", "password_confirm", "new-password") +
        '<p class="field-error" hidden></p></div>' +
        '<div class="auth-actions">' +
        '<button type="submit" class="' + btnClass + '">Update password</button>' +
        "</div>" +
        '<p class="auth-status" data-auth-status role="status" tabindex="-1"></p>' +
        "</form>" +
        '<div class="auth-secondary-links">' +
        '<a href="' + loginHref + '">Back to sign in</a>' +
        '<a href="' + forgotHref + '">Request a new link</a>' +
        "</div></div>"
      );
    }

    if (mode === "logout") {
      return (
        '<div class="auth-shell">' +
        '<h1 class="auth-title">Sign out</h1>' +
        '<p class="auth-lede">End your session on this device.</p>' +
        '<form class="auth-form c-form" data-auth-form="logout" novalidate>' +
        '<div class="auth-actions">' +
        '<button type="submit" class="' + btnClass + '">Sign out</button>' +
        '<a class="' + quietClass + '" href="/app/">Stay signed in</a>' +
        "</div>" +
        '<p class="auth-status" data-auth-status role="status" tabindex="-1"></p>' +
        "</form></div>"
      );
    }

    var isRegister = mode === "register";
    var title = isRegister ? "Begin with yourself." : "Welcome back.";
    var lede = isRegister
      ? "Create your free CureSoulLife member account with email and password."
      : "Sign in with your email and password, or a one-time email code.";
    var otherAuth = isRegister ? loginHref : registerHref;
    var otherLabel = isRegister ? "Already a member? Sign in" : "Create Free Account";
    var submitLabel = isRegister ? "Create free account" : "Sign in";
    var otpEnabled = !!options.otpLoginEnabled && !isRegister;

    return (
      '<div class="auth-shell">' +
      '<h1 class="auth-title" data-auth-title>' + title + "</h1>" +
      '<p class="auth-lede" data-auth-lede>' + lede + "</p>" +
      '<p class="auth-note"><span data-auth-return-label>After sign-in you return to</span>: <code data-auth-return-path>/app/</code></p>' +
      (otpEnabled
        ? '<div class="auth-method-switch" role="tablist" aria-label="Sign-in method">' +
          '<button type="button" class="auth-method is-active" role="tab" aria-selected="true" data-auth-method="password">Password</button>' +
          '<button type="button" class="auth-method" role="tab" aria-selected="false" data-auth-method="otp">Email code</button>' +
          "</div>"
        : "") +
      '<form class="auth-form c-form" data-auth-form="password" data-auth-panel="password" novalidate>' +
      (isRegister
        ? '<div class="field" data-field="full_name">' +
          '<label for="auth-full-name">Full name</label>' +
          '<input id="auth-full-name" name="full_name" type="text" autocomplete="name" maxlength="120" required>' +
          '<p class="field-error" hidden></p></div>'
        : "") +
      '<div class="field" data-field="email">' +
      '<label for="auth-email">Email</label>' +
      '<input id="auth-email" name="email" type="email" autocomplete="email" maxlength="200" required>' +
      '<p class="field-error" hidden></p></div>' +
      '<div class="field" data-field="password">' +
      '<label for="auth-password">Password</label>' +
      passwordFieldControl(
        "auth-password",
        "password",
        isRegister ? "new-password" : "current-password"
      ) +
      '<p class="field-error" hidden></p></div>' +
      (isRegister
        ? '<div class="auth-check" data-field="age_18">' +
          '<input id="auth-age" name="age_18" type="checkbox" value="yes" required>' +
          '<label for="auth-age">I confirm I am 18 years of age or older.</label>' +
          '<p class="field-error" hidden></p></div>' +
          '<div class="auth-check" data-field="terms">' +
          '<input id="auth-terms" name="terms" type="checkbox" value="yes" required>' +
          '<label for="auth-terms">I accept the <a href="' +
          terms +
          '" target="_blank" rel="noopener">Terms of Use</a>.</label>' +
          '<p class="field-error" hidden></p></div>' +
          '<div class="auth-check" data-field="privacy">' +
          '<input id="auth-privacy" name="privacy" type="checkbox" value="yes" required>' +
          '<label for="auth-privacy">I have read and acknowledge the <a href="' +
          privacy +
          '" target="_blank" rel="noopener">Privacy Notice</a>.</label>' +
          '<p class="field-error" hidden></p></div>' +
          '<div class="auth-check auth-check-optional" data-field="marketing">' +
          '<input id="auth-marketing" name="marketing" type="checkbox" value="yes">' +
          '<label for="auth-marketing">Optional: send me occasional updates about practices and programmes. You can change this later.</label></div>' +
          '<p class="auth-free-note">Free to join. No payment required.</p>'
        : "") +
      '<div class="auth-actions">' +
      '<button type="submit" class="' + btnClass + '" data-auth-submit>' + submitLabel + "</button>" +
      "</div>" +
      '<p class="auth-status" data-auth-status role="status" tabindex="-1"></p>' +
      "</form>" +
      (otpEnabled
        ? '<form class="auth-form c-form" data-auth-form="otp-request" data-auth-panel="otp" hidden novalidate>' +
          '<div class="field" data-field="otp_email">' +
          '<label for="auth-otp-email">Email</label>' +
          '<input id="auth-otp-email" name="otp_email" type="email" autocomplete="email" maxlength="200" required>' +
          '<p class="field-error" hidden></p></div>' +
          '<div class="auth-actions">' +
          '<button type="submit" class="' + btnClass + '">Send one-time code</button>' +
          "</div>" +
          '<p class="auth-status" data-auth-otp-status role="status" tabindex="-1"></p>' +
          "</form>" +
          '<form class="auth-form c-form" data-auth-form="otp-verify" data-auth-panel="otp-verify" hidden novalidate>' +
          '<p class="auth-note">Enter the code sent to <strong data-auth-otp-email-mask></strong>.</p>' +
          '<div class="field" data-field="otp_code">' +
          '<label for="auth-otp-code">One-time code</label>' +
          '<input id="auth-otp-code" name="otp_code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8" required>' +
          '<p class="field-error" hidden></p></div>' +
          '<div class="auth-actions">' +
          '<button type="submit" class="' + btnClass + '">Verify &amp; sign in</button>' +
          '<button type="button" class="' + quietClass + '" data-auth-otp-resend>Resend code</button>' +
          '<button type="button" class="' + quietClass + '" data-auth-otp-change-email>Change email</button>' +
          "</div>" +
          '<p class="auth-status" data-auth-otp-verify-status role="status" tabindex="-1"></p>' +
          "</form>"
        : "") +
      '<div class="auth-secondary-links">' +
      (isRegister
        ? ""
        : '<a href="' + forgotHref + '">Forgot password?</a>') +
      '<a href="' + otherAuth + '" data-auth-switch>' + otherLabel + "</a>" +
      '<a href="' + help + '">Get Help</a>' +
      "</div></div>"
    );
  }

  function mount(root, options) {
    if (!root || root.getAttribute("data-auth-mounted") === "1") return null;
    if (!AuthApi) {
      root.innerHTML = '<p class="auth-status" data-tone="error">Sign-in is temporarily unavailable.</p>';
      return null;
    }

    var mode = options.mode || root.getAttribute("data-auth-mode") || "login";
    var siteBase = options.siteBase || root.getAttribute("data-auth-site-base") || "../";
    var cfg = {
      mode: mode,
      otpLoginEnabled: !!options.otpLoginEnabled,
      termsHref: options.termsHref || root.getAttribute("data-auth-terms") || href(siteBase, "terms-of-use/index.html"),
      privacyHref: options.privacyHref || root.getAttribute("data-auth-privacy") || href(siteBase, "privacy-policy/index.html"),
      helpHref: options.helpHref || root.getAttribute("data-auth-help") || href(siteBase, "help/index.html"),
      loginHref: options.loginHref || root.getAttribute("data-auth-login") || href(siteBase, "login/index.html"),
      registerHref: options.registerHref || root.getAttribute("data-auth-register") || href(siteBase, "register/index.html"),
      forgotHref: options.forgotHref || root.getAttribute("data-auth-forgot") || href(siteBase, "forgot-password/index.html"),
      buttonClass: options.buttonClass || root.getAttribute("data-auth-btn-class") || "btn btn-primary",
      quietButtonClass: options.quietButtonClass || root.getAttribute("data-auth-btn-quiet-class") || "btn btn-secondary"
    };

    root.setAttribute("data-auth-mounted", "1");
    root.innerHTML = buildMarkup(cfg);
    bindPasswordToggles(root);

    if (AuthReturn && AuthReturn.boot) {
      AuthReturn.boot();
    } else {
      var pathNode = qs(root, "[data-auth-return-path]");
      if (pathNode) text(pathNode, resolveDestination());
    }

    var statusEl = qs(root, "[data-auth-status]");
    var form = qs(root, "[data-auth-form]");

    async function redirectIfSignedIn() {
      if (mode !== "login" && mode !== "register") return;
      try {
        var me = await AuthApi.getMe();
        if (me.data && me.data.signed_in) {
          goAfterAuth(resolveDestination());
        }
      } catch (e) {
        /* stay */
      }
    }

    function finishAuth(result, purpose) {
      if (!result.ok) {
        setStatus(statusEl, mapApiError(result.data), "error");
        if (result.data && result.data.next === "login" && mode === "register") {
          window.setTimeout(function () {
            window.location.assign(
              AuthReturn && AuthReturn.withReturnParam
                ? AuthReturn.withReturnParam(cfg.loginHref, resolveDestination())
                : cfg.loginHref
            );
          }, 900);
        }
        return;
      }

      if (result.data && result.data.email_confirmation_required) {
        setStatus(
          statusEl,
          result.data.message || "Check your email to confirm your account before signing in.",
          "ok"
        );
        return;
      }

      setStatus(statusEl, "Signed in. Continuing…", "ok");
      if (Analytics && Analytics.track) {
        Analytics.track(purpose === "register" ? "sign_up" : "login");
      }
      var destination = resolveDestination();
      if (purpose === "register") {
        var onboardingPath = "/app/onboarding/";
        destination =
          AuthReturn && AuthReturn.withReturnParam
            ? AuthReturn.withReturnParam(onboardingPath, destination)
            : onboardingPath + "?return=" + encodeURIComponent(destination || "/app/");
      }
      goAfterAuth(destination);
    }

    if (mode === "forgot" && form) {
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        var emailInput = qs(form, "#auth-email");
        var email = String(emailInput && emailInput.value || "").trim().toLowerCase();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          setInvalid(qs(form, '[data-field="email"]'), true, "Enter a valid email address.");
          return;
        }
        setInvalid(qs(form, '[data-field="email"]'), false, "");
        setStatus(statusEl, "Sending…", null);
        var btn = form.querySelector('button[type="submit"]');
        if (btn) btn.disabled = true;
        AuthApi.resetPassword({ action: "request", email: email })
          .then(function (result) {
            setStatus(
              statusEl,
              (result.data && result.data.message) ||
                "If an account exists for that email, you will receive reset instructions shortly.",
              "ok"
            );
          })
          .catch(function () {
            setStatus(statusEl, "Something went wrong. Please try again.", "error");
          })
          .finally(function () {
            if (btn) btn.disabled = false;
          });
      });
      return { mode: mode };
    }

    if (mode === "reset" && form) {
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        qsa(form, "[data-field]").forEach(function (field) {
          setInvalid(field, false, "");
        });
        var password = String(qs(form, "#auth-password") && qs(form, "#auth-password").value || "");
        var confirm = String(
          qs(form, "#auth-password-confirm") && qs(form, "#auth-password-confirm").value || ""
        );
        if (password.length < 8) {
          setInvalid(qs(form, '[data-field="password"]'), true, "Password must be at least 8 characters.");
          return;
        }
        if (password !== confirm) {
          setInvalid(qs(form, '[data-field="password_confirm"]'), true, "Passwords do not match.");
          return;
        }
        var recovery = readRecoveryParams();
        if (!recovery.code && !recovery.token_hash) {
          setStatus(
            statusEl,
            "Open the reset link from your email on this device, then choose a new password.",
            "error"
          );
          return;
        }
        setStatus(statusEl, "Updating…", null);
        var btn = form.querySelector('button[type="submit"]');
        if (btn) btn.disabled = true;
        AuthApi.resetPassword({
          action: "complete",
          password: password,
          code: recovery.code,
          token_hash: recovery.token_hash
        })
          .then(function (result) {
            if (!result.ok) {
              setStatus(statusEl, mapApiError(result.data), "error");
              return;
            }
            setStatus(statusEl, "Password updated. Continuing…", "ok");
            goAfterAuth(resolveDestination());
          })
          .catch(function () {
            setStatus(statusEl, "Something went wrong. Please try again.", "error");
          })
          .finally(function () {
            if (btn) btn.disabled = false;
          });
      });
      return { mode: mode };
    }

    if (mode === "logout" && form) {
      function doLogout() {
        setStatus(statusEl, "Signing out…", null);
        AuthApi.signOut()
          .then(function () {
            setStatus(statusEl, "Signed out.", "ok");
            window.location.assign(cfg.loginHref || "/login/");
          })
          .catch(function () {
            setStatus(statusEl, "Signed out.", "ok");
            window.location.assign(cfg.loginHref || "/login/");
          });
      }
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        doLogout();
      });
      if (root.getAttribute("data-auth-auto") === "1") {
        doLogout();
      }
      return { mode: mode };
    }

    if (form && (mode === "login" || mode === "register")) {
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        qsa(form, "[data-field]").forEach(function (field) {
          setInvalid(field, false, "");
        });

        var email = String(qs(form, "#auth-email") && qs(form, "#auth-email").value || "")
          .trim()
          .toLowerCase();
        var password = String(qs(form, "#auth-password") && qs(form, "#auth-password").value || "");

        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          setInvalid(qs(form, '[data-field="email"]'), true, "Enter a valid email address.");
          return;
        }
        if (password.length < 8) {
          setInvalid(
            qs(form, '[data-field="password"]'),
            true,
            "Password must be at least 8 characters."
          );
          return;
        }

        var payload = { email: email, password: password };
        var purpose = mode === "register" ? "register" : "login";

        if (mode === "register") {
          var fullName = String(qs(form, "#auth-full-name") && qs(form, "#auth-full-name").value || "").trim();
          if (!fullName || fullName.length > 120) {
            setInvalid(qs(form, '[data-field="full_name"]'), true, "Enter your full name.");
            return;
          }
          var age = qs(form, "#auth-age");
          var termsBox = qs(form, "#auth-terms");
          var privacyBox = qs(form, "#auth-privacy");
          var marketingBox = qs(form, "#auth-marketing");
          if (!age || !age.checked) {
            setInvalid(qs(form, '[data-field="age_18"]'), true, "Confirm you are 18 or older.");
            return;
          }
          if (!termsBox || !termsBox.checked) {
            setInvalid(qs(form, '[data-field="terms"]'), true, "Accept the Terms of Use to continue.");
            return;
          }
          if (!privacyBox || !privacyBox.checked) {
            setInvalid(
              qs(form, '[data-field="privacy"]'),
              true,
              "Acknowledge the Privacy Notice to continue."
            );
            return;
          }
          payload.display_name = fullName;
          payload.consents = {
            age_18: true,
            terms: true,
            privacy_notice: true,
            marketing: !!(marketingBox && marketingBox.checked)
          };
          if (Analytics && Analytics.getAttribution) {
            payload.attribution = Analytics.getAttribution();
          }
          if (Analytics && Analytics.track) Analytics.track("registration_start");
        }

        setStatus(statusEl, mode === "register" ? "Creating account…" : "Signing in…", null);
        var btn = qs(form, "[data-auth-submit]");
        if (btn) btn.disabled = true;

        var req =
          mode === "register" ? AuthApi.signUp(payload) : AuthApi.signIn(payload);
        req
          .then(function (result) {
            finishAuth(result, purpose);
          })
          .catch(function () {
            setStatus(statusEl, "Something went wrong. Please try again.", "error");
          })
          .finally(function () {
            if (btn) btn.disabled = false;
          });
      });
    }

    if (cfg.otpLoginEnabled && mode === "login") {
      var otpState = { email: "", resendAt: 0 };
      var passwordPanel = qs(root, '[data-auth-panel="password"]');
      var otpRequest = qs(root, '[data-auth-form="otp-request"]');
      var otpVerify = qs(root, '[data-auth-form="otp-verify"]');
      var otpStatus = qs(root, "[data-auth-otp-status]");
      var otpVerifyStatus = qs(root, "[data-auth-otp-verify-status]");
      var methodBtns = qsa(root, "[data-auth-method]");

      function showPanel(name) {
        if (passwordPanel) passwordPanel.hidden = name !== "password";
        if (otpRequest) otpRequest.hidden = name !== "otp";
        if (otpVerify) otpVerify.hidden = name !== "otp-verify";
        methodBtns.forEach(function (btn) {
          var on = btn.getAttribute("data-auth-method") === (name === "otp-verify" ? "otp" : name);
          btn.classList.toggle("is-active", on);
          btn.setAttribute("aria-selected", on ? "true" : "false");
        });
      }

      methodBtns.forEach(function (btn) {
        btn.addEventListener("click", function () {
          showPanel(btn.getAttribute("data-auth-method") || "password");
        });
      });

      function sendOtp() {
        if (!AuthApi.signInWithOtp) return;
        setStatus(otpStatus, "Sending code…", null);
        setStatus(otpVerifyStatus, "Sending code…", null);
        return AuthApi.signInWithOtp({ email: otpState.email }).then(function (result) {
          if (!result.ok) {
            var msg = mapApiError(result.data);
            setStatus(otpStatus, msg, "error");
            setStatus(otpVerifyStatus, msg, "error");
            return false;
          }
          otpState.resendAt =
            Date.now() + ((result.data && result.data.resend_after_seconds) || 60) * 1000;
          text(qs(root, "[data-auth-otp-email-mask]"), otpState.email);
          setStatus(otpStatus, "", null);
          setStatus(
            otpVerifyStatus,
            (result.data && result.data.message) || "Check your email for the code.",
            "ok"
          );
          showPanel("otp-verify");
          var codeInput = qs(root, "#auth-otp-code");
          if (codeInput) {
            codeInput.value = "";
            codeInput.focus();
          }
          return true;
        });
      }

      if (otpRequest) {
        otpRequest.addEventListener("submit", function (event) {
          event.preventDefault();
          var emailInput = qs(otpRequest, "#auth-otp-email");
          var email = String(emailInput && emailInput.value || "").trim().toLowerCase();
          if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            setInvalid(qs(otpRequest, '[data-field="otp_email"]'), true, "Enter a valid email address.");
            return;
          }
          setInvalid(qs(otpRequest, '[data-field="otp_email"]'), false, "");
          otpState.email = email;
          var btn = otpRequest.querySelector('button[type="submit"]');
          if (btn) btn.disabled = true;
          sendOtp().finally(function () {
            if (btn) btn.disabled = false;
          });
        });
      }

      if (otpVerify) {
        otpVerify.addEventListener("submit", function (event) {
          event.preventDefault();
          var code = String(qs(otpVerify, "#auth-otp-code") && qs(otpVerify, "#auth-otp-code").value || "")
            .replace(/\s+/g, "");
          if (!/^\d{6,8}$/.test(code)) {
            setInvalid(qs(otpVerify, '[data-field="otp_code"]'), true, "Enter the code from your email.");
            return;
          }
          setInvalid(qs(otpVerify, '[data-field="otp_code"]'), false, "");
          setStatus(otpVerifyStatus, "Verifying…", null);
          var btn = otpVerify.querySelector('button[type="submit"]');
          if (btn) btn.disabled = true;
          AuthApi.verifyOtp({ email: otpState.email, code: code })
            .then(function (result) {
              if (!result.ok) {
                setStatus(otpVerifyStatus, mapApiError(result.data), "error");
                return;
              }
              finishAuth(result, "login");
            })
            .catch(function () {
              setStatus(otpVerifyStatus, "Something went wrong. Please try again.", "error");
            })
            .finally(function () {
              if (btn) btn.disabled = false;
            });
        });
      }

      var resendBtn = qs(root, "[data-auth-otp-resend]");
      if (resendBtn) {
        resendBtn.addEventListener("click", function () {
          if (Date.now() < otpState.resendAt) {
            var remain = Math.ceil((otpState.resendAt - Date.now()) / 1000);
            setStatus(otpVerifyStatus, "Please wait " + remain + "s before requesting another code.", "error");
            return;
          }
          resendBtn.disabled = true;
          sendOtp().finally(function () {
            resendBtn.disabled = false;
          });
        });
      }

      var changeEmailBtn = qs(root, "[data-auth-otp-change-email]");
      if (changeEmailBtn) {
        changeEmailBtn.addEventListener("click", function () {
          showPanel("otp");
          setStatus(otpStatus, "", null);
        });
      }
    }

    redirectIfSignedIn();
    return { mode: mode };
  }

  function mountAll(scope) {
    var doc = scope || (typeof document !== "undefined" ? document : null);
    if (!doc) return;
    qsa(doc, "[data-auth-root]").forEach(function (root) {
      var opts = {
        mode: root.getAttribute("data-auth-mode"),
        siteBase: root.getAttribute("data-auth-site-base"),
        buttonClass: root.getAttribute("data-auth-btn-class"),
        quietButtonClass: root.getAttribute("data-auth-btn-quiet-class"),
        otpLoginEnabled: false
      };
      if (opts.mode === "login" && AuthApi && AuthApi.getAuthFlags) {
        AuthApi.getAuthFlags()
          .then(function (flags) {
            opts.otpLoginEnabled = !!(flags && flags.otp_login_enabled);
            mount(root, opts);
          })
          .catch(function () {
            mount(root, opts);
          });
      } else {
        mount(root, opts);
      }
    });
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

  return {
    mount: mount,
    mountAll: mountAll,
    resolveDestination: resolveDestination,
    safePostAuthPath: safePostAuthPath,
    goAfterAuth: goAfterAuth
  };
});
