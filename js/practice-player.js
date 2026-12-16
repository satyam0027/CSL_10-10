/**
 * Member practice player. Loads a short-lived signed link from /api.
 * No autoplay. Real listened time only — seeking does not count as listening.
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

  function pauseOtherAudio(current) {
    var nodes = document.querySelectorAll("audio");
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
      var pos = audio ? audio.currentTime || 0 : 0;
      var total = duration || (audio && audio.duration) || 0;
      if (elapsedEl) elapsedEl.textContent = formatTime(pos);
      if (remainingEl) remainingEl.textContent = "-" + formatTime(Math.max(0, total - pos));
      if (seekEl && total > 0) {
        seekEl.max = String(Math.floor(total));
        seekEl.value = String(Math.floor(pos));
      }
    }

    function paintPlay() {
      if (!playBtn) return;
      var view = playbackButtonView(audio);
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
      var pos = audio ? Math.floor(audio.currentTime || 0) : 0;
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
        if (audio && !audio.paused) saveProgress("interval", false);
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
      if (audio && !audio.paused) audio.pause();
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
      return duration || (audio && audio.duration) || 0;
    }

    function updateMediaSession() {
      var session = mediaSessionApi();
      if (!session || !audio) return;
      try {
        session.playbackState = audio.paused || audio.ended ? "paused" : "playing";
      } catch (e) {
        /* unsupported */
      }
      if (!audio.paused && typeof session.setPositionState === "function") {
        var total = currentDuration();
        var pos = audio.currentTime || 0;
        if (total > 0 && pos <= total) {
          try {
            session.setPositionState({
              duration: total,
              playbackRate: audio.playbackRate || 1,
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
        if (!audio || !ready) return;
        pauseOtherAudio(audio);
        audio.play().catch(function () {
          handleLinkFailure();
        });
      });
      setHandler("pause", function () {
        if (audio) audio.pause();
      });
      setHandler("seekbackward", function () {
        if (!audio) return;
        audio.currentTime = seekBySeconds(audio.currentTime, -15, currentDuration());
        updateMediaSession();
      });
      setHandler("seekforward", function () {
        if (!audio) return;
        audio.currentTime = seekBySeconds(audio.currentTime, 15, currentDuration());
        updateMediaSession();
      });
      setHandler("seekto", function (details) {
        if (!audio || !details || details.seekTime == null) return;
        var total = currentDuration();
        var next = Number(details.seekTime) || 0;
        if (next < 0) next = 0;
        if (total > 0 && next > total) next = total;
        audio.currentTime = next;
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
      if (!audio || !(pendingResume > 0)) return;
      try {
        audio.currentTime = pendingResume;
        lastMediaTime = pendingResume;
      } catch (e) {
        return;
      }
      pendingResume = 0;
      paintTimes();
      updateMediaSession();
    }

    async function attachLink(playUrl, keepPosition, continuePlay) {
      if (!audio) return;
      var pos = keepPosition ? audio.currentTime || lastMediaTime || 0 : 0;
      audio.pause();
      audio.removeAttribute("autoplay");
      audio.preload = "none";
      audio.src = playUrl;
      lastMediaTime = pos;
      if (pos > 0) {
        try {
          audio.currentTime = pos;
        } catch (e) {
          /* wait until metadata */
        }
      }
      paintTimes();
      if (continuePlay) {
        pauseOtherAudio(audio);
        try {
          await audio.play();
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
      return true;
    }

    async function handleLinkFailure() {
      var continuePlay = wasPlaying || (audio && !audio.paused);
      if (!refreshUsed) {
        refreshUsed = true;
        var ok = await refreshLink(continuePlay);
        if (ok) return;
      }
      if (audio) audio.pause();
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
      if (resumeBtn) resumeBtn.hidden = !(resumePosition > 0);
      paintFav();
      rememberLastPractice(slug, data.title || "Practice");
      setMediaSessionMetadata(data.title || "Practice");
      bindMediaSession();
      pendingResume = resumePosition > 0 ? resumePosition : 0;
      await attachLink(data.play_url, false, false);
      applyPendingResume();
      ready = true;
      showError("", false);
      setStatus("Ready when you are. Playback does not start on its own.");
      void completionPercent;
    }

    if (audio) {
      audio.preload = "none";
      audio.removeAttribute("autoplay");
      audio.controls = false;

      audio.addEventListener("play", function () {
        pauseOtherAudio(audio);
        wasPlaying = true;
        lastMediaTime = audio.currentTime || 0;
        paintPlay();
        startSaveLoop();
        applySleep();
        updateMediaSession();
        sendAnalytics("practice_play");
      });
      audio.addEventListener("playing", function () {
        paintPlay();
        updateMediaSession();
      });
      audio.addEventListener("pause", function () {
        wasPlaying = false;
        paintPlay();
        stopSaveLoop();
        updateMediaSession();
        if (!audio.ended) {
          saveProgress("pause", false);
          sendAnalytics("practice_pause");
        }
      });
      audio.addEventListener("waiting", function () {
        paintPlay();
      });
      audio.addEventListener("seeking", function () {
        seeking = true;
      });
      audio.addEventListener("seeked", function () {
        seeking = false;
        lastMediaTime = audio.currentTime || 0;
        paintTimes();
        updateMediaSession();
        saveProgress("seek", false);
      });
      audio.addEventListener("loadedmetadata", function () {
        applyPendingResume();
        paintTimes();
        updateMediaSession();
      });
      audio.addEventListener("timeupdate", function () {
        var delta = countRealPlaybackDelta(
          lastMediaTime,
          audio.currentTime,
          seeking,
          !audio.paused
        );
        if (delta > 0) unsavedDelta += delta;
        lastMediaTime = audio.currentTime || 0;
        paintTimes();
        checkSleepDeadline();
        updateMediaSession();
      });
      audio.addEventListener("ended", function () {
        wasPlaying = false;
        paintPlay();
        stopSaveLoop();
        clearSleep();
        updateMediaSession();
        saveProgress("ended", false);
        setStatus("This practice has ended.");
      });
      audio.addEventListener("error", function () {
        paintPlay();
        if (!ready) return;
        handleLinkFailure();
      });
      paintPlay();
    }

    if (playBtn) {
      playBtn.addEventListener("click", function () {
        if (!audio || !ready) return;
        if (audio.paused) {
          pauseOtherAudio(audio);
          audio.play().catch(function () {
            handleLinkFailure();
          });
        } else {
          audio.pause();
        }
      });
    }
    if (backBtn) {
      backBtn.addEventListener("click", function () {
        if (!audio) return;
        audio.currentTime = seekBySeconds(audio.currentTime, -15, currentDuration());
      });
    }
    if (fwdBtn) {
      fwdBtn.addEventListener("click", function () {
        if (!audio) return;
        audio.currentTime = seekBySeconds(audio.currentTime, 15, currentDuration());
      });
    }
    if (seekEl) {
      seekEl.addEventListener("input", function () {
        if (!audio) return;
        seeking = true;
        audio.currentTime = Number(seekEl.value) || 0;
      });
    }
    if (resumeBtn) {
      resumeBtn.addEventListener("click", function () {
        if (!audio || !ready) return;
        audio.currentTime = resumePosition;
        lastMediaTime = resumePosition;
        paintTimes();
        pauseOtherAudio(audio);
        audio.play().catch(function () {
          handleLinkFailure();
        });
      });
    }
    if (startBtn) {
      startBtn.addEventListener("click", function () {
        if (!audio || !ready) return;
        audio.currentTime = 0;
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
    if (retryBtn) {
      retryBtn.addEventListener("click", async function () {
        showError("", false);
        refreshUsed = false;
        var ok = await refreshLink(true);
        if (!ok) showError("The connection was lost. Please try again.", true);
      });
    }

    window.addEventListener("offline", function () {
      wasPlaying = !!(audio && !audio.paused);
      if (audio) audio.pause();
      showError("The connection was lost. Please try again.", true);
    });
    window.addEventListener("pagehide", function () {
      saveProgress("exit", true);
      clearMediaSession();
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
    rememberLastPractice: rememberLastPractice
  };
});
