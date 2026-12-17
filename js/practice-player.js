/**
 * Member practice player. Loads a short-lived signed link from /api.
 * No autoplay. Real listened or watched time only — seeking does not count.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CSLPracticePlayer = api;
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", function () {
        api.boot();
      });
    } else {
      api.boot();
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var SAVE_EVERY_MS = 30000;
  var SPEEDS = [0.75, 1, 1.25, 1.5];

  function countRealPlaybackDelta(prevTime, currentTime, seeking, playing) {
    if (seeking || !playing) return 0;
    var prev = Number(prevTime);
    var now = Number(currentTime);
    if (!Number.isFinite(prev) || !Number.isFinite(now)) return 0;
    var delta = now - prev;
    if (delta <= 0) return 0;
    if (delta > 2.5) return 0;
    return delta;
  }

  var PLAY_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7.5v9l8-4.5-8-4.5z" fill="currentColor"/></svg>';
  var PAUSE_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 7h3.2v10H8zm4.8 0H16v10h-3.2z" fill="currentColor"/></svg>';

  function playbackButtonView(media) {
    var playing = !!(media && media.paused === false && media.ended !== true);
    return {
      playing: playing,
      icon: playing ? "pause" : "play",
      label: playing ? "Pause" : "Play",
      pressed: playing,
      markup: playing ? PAUSE_ICON : PLAY_ICON
    };
  }

  function formatTime(sec) {
    var s = Math.max(0, Math.floor(Number(sec) || 0));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ":" + (r < 10 ? "0" : "") + r;
  }

  function readSlug() {
    try {
      var params = new URLSearchParams(window.location.search || "");
      return String(params.get("slug") || "")
        .trim()
        .toLowerCase();
    } catch (e) {
      return "";
    }
  }

  function loginHref(slug) {
    var ret = "/app/practices/player/" + (slug ? "?slug=" + encodeURIComponent(slug) : "");
    var ReturnApi = window.CSLAuthReturn;
    if (ReturnApi && ReturnApi.withReturnParam) {
      return ReturnApi.withReturnParam("/app/login/index.html", ret);
    }
    return "/app/login/index.html?return=" + encodeURIComponent(ret);
  }

  function playErrorMessage(status) {
    var code = Number(status) || 0;
    if (code === 401) return "Please sign in again";
    if (code === 403) return "This practice is not available for your account";
    if (code === 404) return "This practice is not available.";
    if (code === 429) return "Please wait a moment and try again";
    return "Something went wrong. Please try again.";
  }

  function pauseOtherMedia(current) {
    var nodes = document.querySelectorAll("audio, video");
    for (var i = 0; i < nodes.length; i += 1) {
      if (nodes[i] !== current && !nodes[i].paused) nodes[i].pause();
    }
  }

  function sleepDeadlineMs(minutes, nowMs) {
    var mins = Number(minutes);
    var now = Number(nowMs);
    if (!Number.isFinite(mins) || mins <= 0) return 0;
    if (!Number.isFinite(now)) now = Date.now();
    return now + mins * 60 * 1000;
  }

  function sleepDeadlineReached(deadlineMs, nowMs) {
    var deadline = Number(deadlineMs);
    var now = Number(nowMs);
    if (!deadline || !Number.isFinite(deadline)) return false;
    if (!Number.isFinite(now)) now = Date.now();
    return now >= deadline;
  }

  function seekBySeconds(current, delta, duration) {
    var pos = Number(current) || 0;
    var next = pos + (Number(delta) || 0);
    if (next < 0) next = 0;
    var total = Number(duration) || 0;
    if (total > 0 && next > total) next = total;
    return next;
  }

  function mediaSessionApi() {
    if (typeof navigator === "undefined") return null;
    if (!("mediaSession" in navigator) || !navigator.mediaSession) return null;
    return navigator.mediaSession;
  }

  function mediaSessionArtwork(origin) {
    var base = String(origin || "");
    return [
      { src: base + "/assets/app/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: base + "/assets/app/icon-512.png", sizes: "512x512", type: "image/png" }
    ];
  }

  function captionLanguage(raw) {
    return String(raw || "")
      .trim()
      .toLowerCase()
      .indexOf("hi") === 0
      ? "hi"
      : "en";
  }

  function captionLabel(lang) {
    return captionLanguage(lang) === "hi" ? "Hindi" : "English";
  }

  function rememberLastPractice(slug, title) {
    var Mini = typeof window !== "undefined" ? window.CSLPracticeMiniBar : null;
    if (Mini && Mini.rememberLastPractice) {
      return Mini.rememberLastPractice(slug, title);
    }
    try {
      var safeSlug = String(slug || "")
        .trim()
        .toLowerCase();
      var safeTitle = String(title || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 120);
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(safeSlug) || !safeTitle) return null;
      localStorage.setItem(
        "csl-practice-resume",
        JSON.stringify({ slug: safeSlug, title: safeTitle })
      );
      return { slug: safeSlug, title: safeTitle };
    } catch (e) {
      return null;
    }
  }

  function boot() {
    var page = document.querySelector("[data-practice-player]");
    if (!page) return;

    var Auth = window.CSLAuthApi;
    var Activity = window.CSLMemberActivity;
    var slug = readSlug();

    var titleEl = page.querySelector("[data-player-title]");
    var categoryEl = page.querySelector("[data-player-category]");
    var durationEl = page.querySelector("[data-player-duration]");
    var prepEl = page.querySelector("[data-player-preparation]");
    var precEl = page.querySelector("[data-player-precautions]");
    var statusEl = page.querySelector("[data-player-status]");
    var errorEl = page.querySelector("[data-player-error]");
    var retryBtn = page.querySelector("[data-player-retry]");
    var playBtn = page.querySelector("[data-player-play]");
    var backBtn = page.querySelector("[data-player-back]");
    var fwdBtn = page.querySelector("[data-player-forward]");
    var seekEl = page.querySelector("[data-player-seek]");
    var elapsedEl = page.querySelector("[data-player-elapsed]");
    var remainingEl = page.querySelector("[data-player-remaining]");
    var resumeBtn = page.querySelector("[data-player-resume]");
    var startBtn = page.querySelector("[data-player-start]");
    var sleepEl = page.querySelector("[data-player-sleep]");
    var speedEl = page.querySelector("[data-player-speed]");
    var favBtn = page.querySelector("[data-player-favourite]");
    var audio = page.querySelector("[data-player-audio]");
    var video = page.querySelector("[data-player-video]");
    var videoStage = page.querySelector("[data-player-video-stage]");
    var captionsTrack = page.querySelector("[data-player-captions]");
    var captionsNoteEl = page.querySelector("[data-player-captions-note]");
    var safetyNoteEl = page.querySelector("[data-player-safety-note]");
    var discomfortOpenBtn = page.querySelector("[data-player-discomfort-open]");
    var discomfortForm = page.querySelector("[data-player-discomfort-form]");
    var discomfortCancelBtn = page.querySelector("[data-player-discomfort-cancel]");
    var discomfortStatusEl = page.querySelector("[data-player-discomfort-status]");
    var discomfortNoteEl = page.querySelector("#player-discomfort-note");
    var media = audio;
    var mediaKind = "audio";
    var captionBlobUrl = "";
    var lastCaptionData = null;

    var duration = 0;
    var resumePosition = 0;
    var completionPercent = 90;
    var saved = false;
    var seeking = false;
    var lastMediaTime = 0;
    var unsavedDelta = 0;
    var saveTimer = null;
    var sleepDeadline = 0;
    var sleepWatch = null;
    var refreshUsed = false;
    var wasPlaying = false;
    var ready = false;
    var pendingResume = 0;
    var mediaSessionBound = false;

    function paintTemplateField(wrapSel, valueSel, value) {
      var wrap = page.querySelector(wrapSel);
      var el = page.querySelector(valueSel);
      var text = value ? String(value) : "";
      if (el) el.textContent = text;
      if (wrap) wrap.hidden = !text;
      return !!text;
    }

    function paintTemplateFields(root, data) {
      var box = root.querySelector("[data-player-template]");
      var line = root.querySelector("[data-player-ayurveda-line]");
      var template = data && data.template;
      var shown = false;
      shown = paintTemplateField("[data-player-instructor-wrap]", "[data-player-instructor]", template === "yoga" ? data.instructor : "") || shown;
      shown = paintTemplateField("[data-player-equipment-wrap]", "[data-player-equipment]", template === "yoga" ? data.equipment : "") || shown;
      shown = paintTemplateField("[data-player-modifications-wrap]", "[data-player-modifications]", template === "yoga" ? data.modifications : "") || shown;
      shown = paintTemplateField("[data-player-evidence-wrap]", "[data-player-evidence]", template === "ayurveda" ? data.evidence_note : "") || shown;
      if (line) {
        line.hidden = template !== "ayurveda";
        if (template === "ayurveda") {
          line.textContent = data.ayurveda_line || "Education only. Not treatment or a personal plan.";
          shown = true;
        }
      }
      if (box) box.hidden = !shown;
    }

    function setStatus(text) {
      if (statusEl) statusEl.textContent = text || "";
    }

    function showError(text, showRetry) {
      if (!errorEl) return;
      errorEl.hidden = !text;
      errorEl.textContent = text || "";
      if (retryBtn) retryBtn.hidden = !showRetry;
    }

    function paintTimes() {
      var pos = media ? media.currentTime || 0 : 0;
      var total = duration || (media && media.duration) || 0;
      if (elapsedEl) elapsedEl.textContent = formatTime(pos);
      if (remainingEl) remainingEl.textContent = "-" + formatTime(Math.max(0, total - pos));
      if (seekEl && total > 0) {
        seekEl.max = String(Math.floor(total));
        seekEl.value = String(Math.floor(pos));
      }
    }

    function paintPlay() {
      if (!playBtn) return;
      var view = playbackButtonView(media);
      playBtn.setAttribute("aria-label", view.label);
      playBtn.setAttribute("aria-pressed", view.pressed ? "true" : "false");
      playBtn.setAttribute("data-playing", view.playing ? "true" : "false");
      playBtn.innerHTML = view.markup;
    }

    function paintFav() {
      if (!favBtn) return;
      favBtn.setAttribute("aria-pressed", saved ? "true" : "false");
      favBtn.textContent = saved ? "Saved to favourites" : "Save to favourites";
    }

    async function sendAnalytics(name) {
      if (!Auth || !Auth.memberPracticePlayPost) return;
      try {
        await Auth.memberPracticePlayPost({ action: "event", slug: slug, event_name: name });
      } catch (e) {
        /* analytics must never block listening */
      }
    }

    async function saveProgress(reason, keepalive) {
      if (!Activity || !Activity.savePosition || !slug) return null;
      var delta = unsavedDelta;
      unsavedDelta = 0;
      var pos = media ? Math.floor(media.currentTime || 0) : 0;
      try {
        var result = await Activity.savePosition(
          {
            subject_kind: "practice",
            subject_key: slug,
            position_seconds: pos,
            playback_delta_seconds: Math.round(delta),
            duration_seconds: duration,
            reason: reason || "interval"
          },
          keepalive ? { keepalive: true } : undefined
        );
        if (result && result.data && result.data.completed_now) {
          sendAnalytics("practice_complete");
        }
        return result;
      } catch (e) {
        unsavedDelta += delta;
        return null;
      }
    }

    function startSaveLoop() {
      stopSaveLoop();
      saveTimer = window.setInterval(function () {
        if (media && !media.paused) saveProgress("interval", false);
      }, SAVE_EVERY_MS);
    }

    function stopSaveLoop() {
      if (saveTimer) {
        window.clearInterval(saveTimer);
        saveTimer = null;
      }
    }

    function clearSleep() {
      sleepDeadline = 0;
      if (sleepWatch) {
        window.clearInterval(sleepWatch);
        sleepWatch = null;
      }
    }

    function checkSleepDeadline() {
      if (!sleepDeadline) return;
      if (!sleepDeadlineReached(sleepDeadline, Date.now())) return;
      clearSleep();
      if (media && !media.paused) media.pause();
    }

    function applySleep() {
      clearSleep();
      var value = sleepEl ? String(sleepEl.value || "off") : "off";
      if (value === "off" || value === "end") return;
      var minutes = Number(value);
      if (!minutes) return;
      sleepDeadline = sleepDeadlineMs(minutes, Date.now());
      sleepWatch = window.setInterval(checkSleepDeadline, 1000);
      checkSleepDeadline();
    }

    function currentDuration() {
      return duration || (media && media.duration) || 0;
    }

    function updateMediaSession() {
      var session = mediaSessionApi();
      if (!session || !media) return;
      try {
        session.playbackState = media.paused || media.ended ? "paused" : "playing";
      } catch (e) {
        /* unsupported */
      }
      if (!media.paused && typeof session.setPositionState === "function") {
        var total = currentDuration();
        var pos = media.currentTime || 0;
        if (total > 0 && pos <= total) {
          try {
            session.setPositionState({
              duration: total,
              playbackRate: media.playbackRate || 1,
              position: pos
            });
          } catch (e) {
            /* ignore invalid position */
          }
        }
      }
    }

    function setMediaSessionMetadata(title) {
      var session = mediaSessionApi();
      if (!session || typeof MediaMetadata === "undefined") return;
      var origin = "";
      try {
        origin = window.location.origin || "";
      } catch (e) {
        origin = "";
      }
      try {
        session.metadata = new MediaMetadata({
          title: title || "Practice",
          artist: "CureSoulLife",
          artwork: mediaSessionArtwork(origin)
        });
      } catch (e) {
        /* unsupported */
      }
    }

    function bindMediaSession() {
      var session = mediaSessionApi();
      if (!session || typeof session.setActionHandler !== "function") return;
      function setHandler(name, handler) {
        try {
          session.setActionHandler(name, handler);
        } catch (e) {
          /* action not supported */
        }
      }
      setHandler("play", function () {
        if (!media || !ready) return;
        pauseOtherMedia(media);
        media.play().catch(function () {
          handleLinkFailure();
        });
      });
      setHandler("pause", function () {
        if (media) media.pause();
      });
      setHandler("seekbackward", function () {
        if (!media) return;
        media.currentTime = seekBySeconds(media.currentTime, -15, currentDuration());
        updateMediaSession();
      });
      setHandler("seekforward", function () {
        if (!media) return;
        media.currentTime = seekBySeconds(media.currentTime, 15, currentDuration());
        updateMediaSession();
      });
      setHandler("seekto", function (details) {
        if (!media || !details || details.seekTime == null) return;
        var total = currentDuration();
        var next = Number(details.seekTime) || 0;
        if (next < 0) next = 0;
        if (total > 0 && next > total) next = total;
        media.currentTime = next;
        updateMediaSession();
      });
      mediaSessionBound = true;
    }

    function clearMediaSession() {
      var session = mediaSessionApi();
      if (!session) return;
      ["play", "pause", "seekbackward", "seekforward", "seekto"].forEach(function (name) {
        try {
          if (typeof session.setActionHandler === "function") session.setActionHandler(name, null);
        } catch (e) {
          /* ignore */
        }
      });
      try {
        session.metadata = null;
      } catch (e) {
        /* ignore */
      }
      try {
        session.playbackState = "none";
      } catch (e) {
        /* ignore */
      }
      mediaSessionBound = false;
    }

    function applyPendingResume() {
      if (!media || !(pendingResume > 0)) return;
      try {
        media.currentTime = pendingResume;
        lastMediaTime = pendingResume;
      } catch (e) {
        return;
      }
      pendingResume = 0;
      paintTimes();
      updateMediaSession();
    }

    function prepareMediaElement(el) {
      if (!el) return;
      el.preload = "none";
      el.removeAttribute("autoplay");
      el.controls = false;
      if (el.tagName === "VIDEO") el.setAttribute("playsinline", "");
    }

    function currentUiLang() {
      try {
        var saved = localStorage.getItem("csl-app-lang");
        if (saved) return saved;
      } catch (e) {}
      return document.documentElement.lang || "en";
    }

    function paintSafetyNote(lang) {
      if (!safetyNoteEl) return;
      var Safety = window.CSLPracticeSafetyNote;
      safetyNoteEl.textContent =
        Safety && Safety.noteFor ? Safety.noteFor(lang || currentUiLang()) : "";
    }

    function setDiscomfortOpen(on) {
      if (!discomfortForm) return;
      discomfortForm.hidden = !on;
      if (discomfortOpenBtn) discomfortOpenBtn.setAttribute("aria-expanded", on ? "true" : "false");
      if (on) {
        var first = discomfortForm.querySelector("input[name='reason_code']");
        if (first) first.focus();
      } else if (discomfortOpenBtn) {
        discomfortOpenBtn.focus();
      }
    }

    function showCaptionNote(on) {
      if (!captionsNoteEl) return;
      captionsNoteEl.hidden = !on;
      captionsNoteEl.textContent = on ? "Captions could not load" : "";
    }

    function revokeCaptionBlob() {
      if (!captionBlobUrl) return;
      try {
        URL.revokeObjectURL(captionBlobUrl);
      } catch (e) {
        /* ignore */
      }
      captionBlobUrl = "";
    }

    function applyCaptionTrackMeta(language) {
      if (!captionsTrack) return;
      var lang = captionLanguage(language);
      captionsTrack.srclang = lang;
      captionsTrack.label = captionLabel(lang);
    }

    async function loadCaptions(data) {
      lastCaptionData = data || lastCaptionData;
      revokeCaptionBlob();
      showCaptionNote(false);
      if (captionsTrack) captionsTrack.removeAttribute("src");
      applyCaptionTrackMeta(lastCaptionData && lastCaptionData.language);
      if (!lastCaptionData || !lastCaptionData.captions_url) return;
      if (!Auth || !Auth.memberPracticeCaptionsGet) {
        showCaptionNote(true);
        return;
      }
      try {
        var result = await Auth.memberPracticeCaptionsGet(slug);
        if (!result || !result.ok || !result.text) {
          showCaptionNote(true);
          return;
        }
        var blob = new Blob([result.text], { type: "text/vtt" });
        captionBlobUrl = URL.createObjectURL(blob);
        if (captionsTrack) {
          captionsTrack.src = captionBlobUrl;
          captionsTrack.default = true;
        }
      } catch (e) {
        showCaptionNote(true);
      }
    }

    function applyMediaKind(kind) {
      mediaKind = kind === "video" ? "video" : "audio";
      if (audio && audio !== media) {
        audio.pause();
        audio.removeAttribute("src");
      }
      if (video && video !== media) {
        video.pause();
        video.removeAttribute("src");
      }
      if (mediaKind === "video" && video) {
        if (audio) {
          audio.pause();
          audio.removeAttribute("src");
        }
        media = video;
        if (videoStage) videoStage.hidden = false;
        video.hidden = false;
      } else {
        if (video) {
          video.pause();
          video.removeAttribute("src");
          video.hidden = true;
        }
        if (videoStage) videoStage.hidden = true;
        media = audio;
      }
    }

    async function attachLink(playUrl, keepPosition, continuePlay) {
      if (!media) return;
      var pos = keepPosition ? media.currentTime || lastMediaTime || 0 : 0;
      media.pause();
      prepareMediaElement(media);
      media.src = playUrl;
      lastMediaTime = pos;
      if (pos > 0) {
        try {
          media.currentTime = pos;
        } catch (e) {
          /* wait until metadata */
        }
      }
      paintTimes();
      if (continuePlay) {
        pauseOtherMedia(media);
        try {
          await media.play();
        } catch (e) {
          setStatus("Press play to continue.");
        }
      }
    }

    async function refreshLink(continuePlay) {
      if (!Auth || !Auth.memberPracticePlayPost) return false;
      var result = await Auth.memberPracticePlayPost({ action: "refresh", slug: slug });
      if (!result.ok || !result.data || !result.data.play_url) {
        showError(playErrorMessage(result && result.status), true);
        return false;
      }
      showError("", false);
      await attachLink(result.data.play_url, true, continuePlay);
      loadCaptions(result.data);
      return true;
    }

    async function handleLinkFailure() {
      var continuePlay = wasPlaying || (media && !media.paused);
      if (!refreshUsed) {
        refreshUsed = true;
        var ok = await refreshLink(continuePlay);
        if (ok) return;
      }
      if (media) media.pause();
      showError("Something went wrong. Please try again.", true);
    }

    async function loadPractice() {
      if (!slug) {
        showError("This practice is not available.", false);
        return;
      }
      if (!Auth || !Auth.getMe || !Auth.memberPracticePlayGet) {
        showError("Something went wrong. Please try again.", false);
        return;
      }
      if (Auth.ensureCsrf) await Auth.ensureCsrf();
      var me = await Auth.getMe();
      var signedIn = !!(me && me.ok && me.data && me.data.signed_in);
      if (!signedIn) {
        window.location.replace(loginHref(slug));
        return;
      }

      var result = await Auth.memberPracticePlayGet(slug);
      if (!result.ok || !result.data || !result.data.play_url) {
        var status = result && result.status;
        showError(
          playErrorMessage(status),
          status !== 401 && status !== 403 && status !== 404
        );
        return;
      }

      var data = result.data;
      duration = Number(data.duration_seconds) || 0;
      resumePosition = Number(data.resume_position_seconds) || 0;
      completionPercent = Number(data.completion_percent) || 90;
      saved = !!data.saved;
      if (titleEl) titleEl.textContent = data.title || "Practice";
      if (categoryEl) categoryEl.textContent = data.category || "Practice";
      if (durationEl) durationEl.textContent = formatTime(duration);
      if (prepEl) {
        prepEl.textContent = data.preparation || "Sit or lie down comfortably. Keep the volume gentle.";
      }
      if (precEl) {
        precEl.textContent =
          data.precautions || "Stop if you feel unwell. This practice is not medical care.";
      }
      paintTemplateFields(page, data);
      if (resumeBtn) resumeBtn.hidden = !(resumePosition > 0);
      paintFav();
      rememberLastPractice(slug, data.title || "Practice");
      setMediaSessionMetadata(data.title || "Practice");
      bindMediaSession();
      pendingResume = resumePosition > 0 ? resumePosition : 0;
      applyMediaKind(data.media_kind);
      applyCaptionTrackMeta(data.language);
      await attachLink(data.play_url, false, false);
      applyPendingResume();
      ready = true;
      showError("", false);
      setStatus("Ready when you are. Playback does not start on its own.");
      loadCaptions(data);
      void completionPercent;
    }

    function bindMediaElement(el) {
      if (!el) return;
      prepareMediaElement(el);

      el.addEventListener("play", function () {
        media = el;
        pauseOtherMedia(el);
        wasPlaying = true;
        lastMediaTime = el.currentTime || 0;
        paintPlay();
        startSaveLoop();
        applySleep();
        updateMediaSession();
        sendAnalytics("practice_play");
      });
      el.addEventListener("playing", function () {
        if (media !== el) return;
        paintPlay();
        updateMediaSession();
      });
      el.addEventListener("pause", function () {
        if (media !== el) return;
        wasPlaying = false;
        paintPlay();
        stopSaveLoop();
        updateMediaSession();
        if (!el.ended) {
          saveProgress("pause", false);
          sendAnalytics("practice_pause");
        }
      });
      el.addEventListener("waiting", function () {
        if (media !== el) return;
        paintPlay();
      });
      el.addEventListener("seeking", function () {
        if (media !== el) return;
        seeking = true;
      });
      el.addEventListener("seeked", function () {
        if (media !== el) return;
        seeking = false;
        lastMediaTime = el.currentTime || 0;
        paintTimes();
        updateMediaSession();
        saveProgress("seek", false);
      });
      el.addEventListener("loadedmetadata", function () {
        if (media !== el) return;
        applyPendingResume();
        paintTimes();
        updateMediaSession();
      });
      el.addEventListener("timeupdate", function () {
        if (media !== el) return;
        var delta = countRealPlaybackDelta(
          lastMediaTime,
          el.currentTime,
          seeking,
          !el.paused
        );
        if (delta > 0) unsavedDelta += delta;
        lastMediaTime = el.currentTime || 0;
        paintTimes();
        checkSleepDeadline();
        updateMediaSession();
      });
      el.addEventListener("ended", function () {
        if (media !== el) return;
        wasPlaying = false;
        paintPlay();
        stopSaveLoop();
        clearSleep();
        updateMediaSession();
        saveProgress("ended", false);
        setStatus("This practice has ended.");
      });
      el.addEventListener("error", function () {
        if (media !== el) return;
        paintPlay();
        if (!ready) return;
        handleLinkFailure();
      });
    }

    bindMediaElement(audio);
    bindMediaElement(video);
    paintPlay();

    if (playBtn) {
      playBtn.addEventListener("click", function () {
        if (!media || !ready) return;
        if (media.paused) {
          pauseOtherMedia(media);
          media.play().catch(function () {
            handleLinkFailure();
          });
        } else {
          media.pause();
        }
      });
    }
    if (backBtn) {
      backBtn.addEventListener("click", function () {
        if (!media) return;
        media.currentTime = seekBySeconds(media.currentTime, -15, currentDuration());
      });
    }
    if (fwdBtn) {
      fwdBtn.addEventListener("click", function () {
        if (!media) return;
        media.currentTime = seekBySeconds(media.currentTime, 15, currentDuration());
      });
    }
    if (seekEl) {
      seekEl.addEventListener("input", function () {
        if (!media) return;
        seeking = true;
        media.currentTime = Number(seekEl.value) || 0;
      });
    }
    if (resumeBtn) {
      resumeBtn.addEventListener("click", function () {
        if (!media || !ready) return;
        media.currentTime = resumePosition;
        lastMediaTime = resumePosition;
        paintTimes();
        pauseOtherMedia(media);
        media.play().catch(function () {
          handleLinkFailure();
        });
      });
    }
    if (startBtn) {
      startBtn.addEventListener("click", function () {
        if (!media || !ready) return;
        media.currentTime = 0;
        lastMediaTime = 0;
        paintTimes();
        if (Activity && Activity.restart) {
          Activity.restart({ subject_key: slug, item_key: slug });
        }
      });
    }
    if (sleepEl) sleepEl.addEventListener("change", applySleep);
    if (speedEl) {
      speedEl.addEventListener("change", function () {
        var rate = Number(speedEl.value) || 1;
        if (SPEEDS.indexOf(rate) === -1) rate = 1;
        if (audio) audio.playbackRate = rate;
        if (video) video.playbackRate = rate;
      });
    }
    if (favBtn) {
      favBtn.addEventListener("click", async function () {
        if (!Activity) return;
        if (saved) {
          await Activity.unsaveItem({ item_kind: "practice", item_key: slug });
          saved = false;
        } else {
          await Activity.saveItem({ item_kind: "practice", item_key: slug });
          saved = true;
        }
        paintFav();
      });
    }
    paintSafetyNote();
    document.querySelectorAll("[data-app-lang]").forEach(function (select) {
      select.addEventListener("change", function () {
        paintSafetyNote(select.value);
      });
    });

    if (discomfortOpenBtn) {
      discomfortOpenBtn.addEventListener("click", function () {
        setDiscomfortOpen(discomfortForm && discomfortForm.hidden);
      });
    }
    if (discomfortCancelBtn) {
      discomfortCancelBtn.addEventListener("click", function () {
        setDiscomfortOpen(false);
      });
    }
    if (discomfortForm) {
      discomfortForm.addEventListener("keydown", function (ev) {
        if (ev.key === "Escape") {
          ev.preventDefault();
          setDiscomfortOpen(false);
        }
      });
      discomfortForm.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        if (!Auth || !Auth.memberPracticeDiscomfortPost) return;
        var chosen = discomfortForm.querySelector("input[name='reason_code']:checked");
        if (!chosen) {
          if (discomfortStatusEl) discomfortStatusEl.textContent = "Choose a reason before sending.";
          return;
        }
        var note = discomfortNoteEl ? String(discomfortNoteEl.value || "").trim().slice(0, 280) : "";
        var contact = discomfortForm.querySelector("input[name='contact_ok']");
        if (discomfortStatusEl) discomfortStatusEl.textContent = "Sending…";
        try {
          var result = await Auth.memberPracticeDiscomfortPost({
            slug: slug,
            reason_code: chosen.value,
            note: note,
            contact_ok: !!(contact && contact.checked)
          });
          var body = (result && result.data) || {};
          if (!result || !result.ok || !body.ok) {
            if (discomfortStatusEl) {
              discomfortStatusEl.textContent =
                (body && (body.message || body.error)) || "The report could not be sent. Please try again.";
            }
            return;
          }
          if (discomfortStatusEl) discomfortStatusEl.textContent = body.message || "Thank you. Your report has been received.";
          discomfortForm.reset();
        } catch (e) {
          if (discomfortStatusEl) discomfortStatusEl.textContent = "The report could not be sent. Please try again.";
        }
      });
    }

    if (retryBtn) {
      retryBtn.addEventListener("click", async function () {
        showError("", false);
        refreshUsed = false;
        var ok = await refreshLink(true);
        if (!ok) showError("The connection was lost. Please try again.", true);
      });
    }

    window.addEventListener("offline", function () {
      wasPlaying = !!(media && !media.paused);
      if (media) media.pause();
      showError("The connection was lost. Please try again.", true);
    });
    window.addEventListener("pagehide", function () {
      saveProgress("exit", true);
      clearMediaSession();
      revokeCaptionBlob();
    });
    window.addEventListener("pageshow", function () {
      checkSleepDeadline();
      if (!mediaSessionBound && ready) bindMediaSession();
      updateMediaSession();
    });
    document.addEventListener("visibilitychange", function () {
      /* Screen lock and tab hide must not pause playback. */
      checkSleepDeadline();
      if (document.visibilityState === "hidden") saveProgress("exit", true);
      else updateMediaSession();
    });

    loadPractice().catch(function () {
      showError("Something went wrong. Please try again.", true);
    });
  }

  return {
    boot: boot,
    countRealPlaybackDelta: countRealPlaybackDelta,
    formatTime: formatTime,
    playErrorMessage: playErrorMessage,
    playbackButtonView: playbackButtonView,
    sleepDeadlineMs: sleepDeadlineMs,
    sleepDeadlineReached: sleepDeadlineReached,
    seekBySeconds: seekBySeconds,
    mediaSessionArtwork: mediaSessionArtwork,
    rememberLastPractice: rememberLastPractice,
    captionLanguage: captionLanguage,
    captionLabel: captionLabel
  };
});
