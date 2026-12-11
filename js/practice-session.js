/**
 * Practice session: Resume / Restart / Save / Remove + real elapsed playback ticks.
 * No audio element yet — Play starts a wall-clock session timer (real listening time).
 * Position saved on interval, pause, completion and exit.
 */
(function () {
  var root = document.querySelector("[data-practice-session]");
  if (!root) return;

  var Activity = window.CSLMemberActivity;
  if (!Activity) return;

  var slug = root.getAttribute("data-practice-key") || "test-yoga-nidra-short";
  var duration = parseInt(root.getAttribute("data-duration-seconds") || "1800", 10) || 1800;
  var completionPercent = 90;

  var playBtn = root.querySelector("[data-session-play]");
  var resumeBtn = root.querySelector("[data-session-resume]");
  var restartBtn = root.querySelector("[data-session-restart]");
  var saveBtn = root.querySelector("[data-session-save]");
  var removeBtn = root.querySelector("[data-session-remove]");
  var seek = root.querySelector("[data-session-seek]");
  var timeEl = root.querySelector("[data-session-time]");
  var endEl = root.querySelector("[data-session-end]");
  var statusEl = root.querySelector("[data-session-status]");
  var pillEl = root.querySelector("[data-session-pill]");

  var playing = false;
  var position = 0;
  var playbackTotal = 0;
  var lastTick = 0;
  var unsavedDelta = 0;
  var saved = false;
  var completed = false;
  var timer = null;
  var started = false;

  function fmt(sec) {
    var s = Math.max(0, Math.floor(sec));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ":" + (r < 10 ? "0" : "") + r;
  }

  function setStatus(text) {
    if (statusEl) statusEl.textContent = text || "";
  }

  function render() {
    if (seek) {
      seek.value = String(Math.min(100, Math.round((position / duration) * 100)));
      seek.setAttribute("aria-valuetext", fmt(position) + " of " + fmt(duration));
    }
    if (timeEl) timeEl.textContent = fmt(position);
    if (endEl) endEl.textContent = fmt(duration);
    if (pillEl) {
      pillEl.textContent = completed
        ? "Completed"
        : playing
          ? "Playing"
          : position > 0
            ? "Paused"
            : "Ready";
    }
    if (resumeBtn) resumeBtn.hidden = !(position > 0 && !playing && !completed);
    if (restartBtn) restartBtn.hidden = !(position > 0 || completed);
    if (saveBtn) saveBtn.hidden = !!saved;
    if (removeBtn) removeBtn.hidden = !saved;
  }

  function flushPosition(reason) {
    if (unsavedDelta <= 0 && reason === "interval") return Promise.resolve();
    var delta = unsavedDelta;
    unsavedDelta = 0;
    return Activity.savePosition({
      subject_kind: "practice",
      subject_key: slug,
      position_seconds: Math.floor(position),
      playback_delta_seconds: Math.floor(delta),
      duration_seconds: duration,
      reason: reason || "position"
    }).then(function (res) {
      if (res && res.ok && res.data && res.data.completed_now) {
        completed = true;
        playing = false;
        stopTimer();
        setStatus("Marked complete at " + completionPercent + "% real playback.");
        if (window.CSLMarkPracticeCompleted) window.CSLMarkPracticeCompleted();
      }
      return res;
    });
  }

  function stopTimer() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    lastTick = 0;
  }

  function onTick() {
    if (!playing) return;
    var now = Date.now();
    var delta = (now - lastTick) / 1000;
    lastTick = now;
    if (delta > 0 && delta < 5) {
      position = Math.min(duration, position + delta);
      playbackTotal += delta;
      unsavedDelta += delta;
      render();
      if (position >= duration) {
        playing = false;
        stopTimer();
        flushPosition("complete").then(function () {
          return Activity.recordEvent("practice_complete", {
            subject_kind: "practice",
            subject_key: slug,
            position_seconds: Math.floor(position),
            playback_delta_seconds: 0,
            duration_seconds: duration
          });
        });
      }
    }
  }

  function startTimer() {
    stopTimer();
    lastTick = Date.now();
    timer = setInterval(function () {
      onTick();
      if (unsavedDelta >= 10) flushPosition("interval");
    }, 1000);
  }

  function startOrResume(isResume) {
    if (completed) return;
    playing = true;
    render();
    startTimer();
    var type = isResume || position > 0 ? "practice_resume" : "practice_start";
    if (!started || isResume) {
      started = true;
      Activity.recordEvent(type, {
        subject_kind: "practice",
        subject_key: slug,
        position_seconds: Math.floor(position),
        playback_delta_seconds: 0,
        duration_seconds: duration
      });
    }
    setStatus(isResume ? "Resumed. Minutes count from real session time." : "Started. Minutes count from real session time.");
  }

  function pause() {
    if (!playing) return;
    playing = false;
    stopTimer();
    flushPosition("pause");
    setStatus("Paused. Position saved.");
    render();
  }

  if (playBtn) {
    playBtn.addEventListener("click", function () {
      if (playing) pause();
      else startOrResume(position > 0);
    });
    playBtn.disabled = false;
  }
  if (resumeBtn) {
    resumeBtn.addEventListener("click", function () {
      startOrResume(true);
    });
  }
  if (restartBtn) {
    restartBtn.addEventListener("click", function () {
      pause();
      Activity.restart({ subject_kind: "practice", subject_key: slug }).then(function () {
        position = 0;
        unsavedDelta = 0;
        completed = false;
        started = false;
        setStatus("Restarted from the beginning. Past minutes are kept in My Progress.");
        render();
      });
    });
  }
  if (saveBtn) {
    saveBtn.addEventListener("click", function () {
      Activity.saveItem({
        item_kind: "practice",
        item_key: slug
      }).then(function (res) {
        if (res && res.ok) {
          saved = true;
          setStatus("Saved.");
          render();
        }
      });
    });
  }
  if (removeBtn) {
    removeBtn.addEventListener("click", function () {
      Activity.unsaveItem({
        item_kind: "practice",
        item_key: slug
      }).then(function (res) {
        if (res && res.ok) {
          saved = false;
          setStatus("Removed from saved.");
          render();
        }
      });
    });
  }

  window.addEventListener("pagehide", function () {
    if (playing) {
      playing = false;
      stopTimer();
    }
    if (unsavedDelta > 0 || position > 0) {
      // keepalive-friendly best effort
      flushPosition("exit");
    }
  });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") flushPosition("exit");
  });

  Activity.get("practice", { key: slug }).then(function (res) {
    if (!res || !res.ok || !res.data) {
      render();
      return;
    }
    if (res.data.completion_percent) completionPercent = res.data.completion_percent;
    if (res.data.practice && res.data.practice.duration_seconds) {
      duration = res.data.practice.duration_seconds;
    }
    if (res.data.progress) {
      position = Number(res.data.progress.position_seconds) || 0;
      playbackTotal = Number(res.data.progress.playback_seconds) || 0;
      completed = !!res.data.progress.completed;
    }
    saved = !!res.data.saved;
    render();
    Activity.markViewed({ item_kind: "practice", item_key: slug });
  });

  // Recently viewed + history lists on the practices page
  function fillList(sel, rows, emptyKey) {
    var el = document.querySelector(sel);
    if (!el) return;
    el.innerHTML = "";
    if (!rows || !rows.length) {
      var p = document.createElement("p");
      p.className = "app-note";
      p.textContent = emptyKey;
      el.appendChild(p);
      return;
    }
    var ul = document.createElement("ul");
    ul.className = "app-home-list";
    rows.forEach(function (row) {
      var li = document.createElement("li");
      var a = document.createElement("a");
      a.href = row.href || "./index.html";
      var strong = document.createElement("strong");
      strong.textContent = row.title || row.subject_key || row.item_key || "Practice";
      a.appendChild(strong);
      if (row.occurred_at || row.viewed_at || row.saved_at) {
        var span = document.createElement("span");
        span.className = "app-home-meta";
        span.textContent = row.event_type
          ? row.event_type + " · " + (row.occurred_at || "")
          : row.viewed_at || row.saved_at || "";
        a.appendChild(span);
      }
      li.appendChild(a);
      ul.appendChild(li);
    });
    el.appendChild(ul);
  }

  Activity.get("recent").then(function (res) {
    fillList(
      "[data-practice-recent]",
      res && res.data && res.data.recent,
      "No recently viewed practices yet."
    );
  });
  Activity.get("history").then(function (res) {
    fillList(
      "[data-practice-history]",
      res && res.data && res.data.history,
      "No practice history yet."
    );
  });
  Activity.get("saved").then(function (res) {
    fillList(
      "[data-practice-saved]",
      res && res.data && res.data.saved,
      "No saved practices yet."
    );
  });
})();
