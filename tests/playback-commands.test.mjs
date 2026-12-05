import assert from "node:assert/strict";
import test from "node:test";

const {
  playbackCommandById,
  formatPlaybackHelpMarkdown,
  PLAYBACK_COMMANDS,
  DISCOVERY_COMMANDS,
} = await import("../lib/playback-commands.ts");

test("playbackCommandById resolves known commands", () => {
  assert.equal(playbackCommandById("next")?.command, "/spotify:next");
  assert.equal(playbackCommandById("pause")?.command, "/spotify:pause");
});

test("formatPlaybackHelpMarkdown lists all playback commands", () => {
  const md = formatPlaybackHelpMarkdown();
  for (const entry of PLAYBACK_COMMANDS) {
    assert.match(md, new RegExp(entry.command.replace("/", "\/")));
  }
});

test("formatPlaybackHelpMarkdown lists discovery commands without an X API mode", () => {
  const md = formatPlaybackHelpMarkdown();
  for (const entry of DISCOVERY_COMMANDS) {
    assert.ok(md.includes(`| ${entry.command} | ${entry.description} |`));
  }
  // Case-insensitive: an `X api で投稿` style claim must fail the guard too.
  assert.doesNotMatch(md, /api/i);
});
