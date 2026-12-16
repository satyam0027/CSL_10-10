/**
 * Play/pause button icon and label follow the audio element, not the click.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";

const require = createRequire(import.meta.url);
const player = require("../js/practice-player.js");

describe("practice player play button", () => {
  test("paused, ended and not started show Play", () => {
    const paused = player.playbackButtonView({ paused: true, ended: false });
    assert.equal(paused.icon, "play");
    assert.equal(paused.label, "Play");
    assert.equal(paused.pressed, false);
    assert.match(paused.markup, /M9 7\.5v9l8-4\.5-8-4\.5z/);

    const ended = player.playbackButtonView({ paused: true, ended: true });
    assert.equal(ended.icon, "play");
    assert.equal(ended.label, "Play");
    assert.equal(ended.pressed, false);

    const idle = player.playbackButtonView({ paused: true, ended: false });
    assert.equal(idle.label, "Play");
  });

  test("playing shows Pause", () => {
    const playing = player.playbackButtonView({ paused: false, ended: false });
    assert.equal(playing.icon, "pause");
    assert.equal(playing.label, "Pause");
    assert.equal(playing.pressed, true);
    assert.match(playing.markup, /M8 7h3\.2v10H8z/);
  });

  test("sleep timer pause returns the button to Play", () => {
    const before = player.playbackButtonView({ paused: false, ended: false });
    assert.equal(before.label, "Pause");
    const afterSleepPause = player.playbackButtonView({ paused: true, ended: false });
    assert.equal(afterSleepPause.icon, "play");
    assert.equal(afterSleepPause.label, "Play");
    assert.equal(afterSleepPause.pressed, false);
  });
});
