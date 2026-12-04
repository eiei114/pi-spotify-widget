import assert from "node:assert/strict";
import test from "node:test";

const {
  renderError,
  renderIdle,
  renderNoAuth,
  renderSnapshot,
  __testing,
} = await import("../lib/widget-render.ts");

const theme = {
  fg: (_color, text) => text,
};

test("renderNoAuth prompts login", () => {
  assert.deepEqual(renderNoAuth(theme), ["♫ Run /spotify:login"]);
});

const snapshot = {
  track: "Track Name",
  artist: "Artist Name",
  isPlaying: true,
  progressMs: 90_000,
  durationMs: 240_000,
  fetchedAt: 1_700_000_000_000,
};

test("renderIdle shows nothing playing on one line", () => {
  const lines = renderIdle({ ...snapshot, track: "", artist: "", isPlaying: false, fetchedAt: 1_700_000_000_000 }, theme, { now: 1_700_000_018_000 });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /Nothing playing/);
});

test("renderSnapshot uses two compact lines", () => {
  const lines = renderSnapshot(snapshot, theme, { now: 1_700_000_010_000 });
  assert.equal(lines.length, 2);
  assert.match(lines[0], /▶ Track Name — Artist Name/);
  assert.match(lines[1], /1:40 .* 4:00/);
  assert.match(lines[1], /●/);
});

test("renderSnapshot extrapolates progress while playing", () => {
  const early = __testing.renderProgressLine(snapshot, 1_700_000_000_000);
  const later = __testing.renderProgressLine(snapshot, 1_700_000_015_000);
  assert.notEqual(early, later);
  assert.match(later, /^1:4\d /);
});

test("renderSnapshot shows paused icon and frozen progress", () => {
  const lines = renderSnapshot({ ...snapshot, isPlaying: false }, theme, { now: 1_700_000_030_000 });
  assert.equal(lines.length, 2);
  assert.match(lines[0], /⏸ Track Name/);
  assert.match(lines[1], /^1:30 .*◆.* 4:00$/);
});

test("renderSnapshot caps paused progress at the end of the track", () => {
  const paused = { ...snapshot, isPlaying: false, progressMs: 181_000, durationMs: 180_000 };
  const lines = renderSnapshot(paused, theme, { now: paused.fetchedAt + 30_000 });
  assert.equal(lines[1], `3:00 ${"━".repeat(17)}◆ 3:00`);
});

test("renderSnapshot shows only elapsed time when duration is missing", () => {
  const paused = { ...snapshot, isPlaying: false, durationMs: undefined };
  const lines = renderSnapshot(paused, theme, { now: paused.fetchedAt + 30_000 });
  assert.equal(lines[1], "1:30 elapsed");
});

test("renderSnapshot marks stale snapshots", () => {
  const lines = renderSnapshot(snapshot, theme, { stale: true, now: 1_700_000_030_000 });
  assert.match(lines[0], /\(stale\)/);
});

test("displayWidth counts graphemes in terminal columns", () => {
  assert.equal(__testing.displayWidth("Track — Artist"), 14);
  assert.equal(__testing.displayWidth("e\u0301"), 1);
  assert.equal(__testing.displayWidth("\u2764\ufe0f"), 2);
  assert.equal(__testing.displayWidth("a⭐あア漢🀄🙂"), 1 + 2 + 2 + 2 + 2 + 2 + 2);
});

test("truncate keeps wide symbols inside the column budget", () => {
  const truncated = __testing.truncate("⭐".repeat(40), 48);
  assert.equal(truncated, `${"⭐".repeat(23)}…`);
  assert.equal(__testing.displayWidth(truncated), 47);
  assert.ok(__testing.displayWidth(truncated) <= 48);
});

test("truncate leaves metadata that fits untouched", () => {
  assert.equal(__testing.truncate("  Track Name — Artist Name  ", 48), "Track Name — Artist Name");
  assert.equal(__testing.truncate("a".repeat(48), 48), "a".repeat(48));
});

test("truncate keeps an ASCII name one column past the budget inside the budget", () => {
  const truncated = __testing.truncate("a".repeat(49), 48);
  assert.equal(truncated, `${"a".repeat(47)}…`);
  assert.equal(__testing.displayWidth(truncated), 48);
});

test("truncate never splits a surrogate pair", () => {
  const truncated = __testing.truncate(`${"a".repeat(46)}🙂${"b".repeat(10)}`, 48);
  assert.equal(truncated, `${"a".repeat(46)}…`);
  assert.ok(!truncated.includes("\uFFFD"));
  const chars = Array.from(truncated);
  assert.equal(chars.join(""), truncated);
  assert.ok(chars.every((char) => !/[\uD800-\uDFFF]/.test(char)));
});

test("truncate drops an unpaired surrogate that arrives in the source text", () => {
  // Spotify metadata can already carry an unpaired half; it must not survive.
  const truncated = __testing.truncate("a".repeat(46) + "\uD83D" + "b".repeat(10), 48);
  // The unpaired half is dropped first, so 47 of the remaining 56 columns fit.
  assert.equal(truncated, "a".repeat(46) + "b" + "\u2026");
  assert.ok(!/[\uD800-\uDFFF]/.test(truncated));
  assert.equal(__testing.displayWidth(truncated), 48);
});

test("displayWidth counts a regional-indicator flag as two columns", () => {
  assert.equal(__testing.displayWidth("\u{1F1EF}\u{1F1F5}"), 2);
  assert.equal(__testing.displayWidth("\u{1F1EF}"), 1);
  assert.equal(__testing.displayWidth("a\u{1F1EF}\u{1F1F5}"), 3);
  // Counting the flag as one column would let it through and draw 49 columns.
  assert.equal(__testing.truncate("a".repeat(46) + "\u{1F1EF}\u{1F1F5}" + "b".repeat(5), 48), "a".repeat(46) + "\u2026");
});

test("renderSnapshot keeps astral characters whole at the truncation boundary", () => {
  const lines = renderSnapshot({ ...snapshot, track: "a".repeat(43), artist: `🙂${"b".repeat(10)}` }, theme, { now: 1_700_000_010_000 });
  assert.equal(lines[0], `♫ ▶ ${"a".repeat(43)} — …`);
  assert.ok(!lines[0].includes("\uFFFD"));
  assert.ok(Array.from(lines[0]).every((char) => !/[\uD800-\uDFFF]/.test(char)));
});

test("renderSnapshot truncates wide metadata to the same visible width as ASCII", () => {
  const wide = renderSnapshot({ ...snapshot, track: "日".repeat(21), artist: "本".repeat(10) }, theme, { now: 1_700_000_010_000 });
  const ascii = renderSnapshot({ ...snapshot, track: "a".repeat(40), artist: "b".repeat(40) }, theme, { now: 1_700_000_010_000 });
  assert.equal(wide[0], `♫ ▶ ${"日".repeat(21)} — 本…`);
  assert.equal(wide.length, 2);
  assert.equal(__testing.displayWidth(wide[0]), __testing.displayWidth(ascii[0]));
  assert.equal(__testing.displayWidth(wide[0]), 4 + 48);
  assert.equal(__testing.displayWidth(wide[1]), __testing.displayWidth(ascii[1]));
});

test("renderSeekBar renders playhead inside the bar", () => {
  const bar = __testing.renderSeekBar(60_000, 120_000);
  assert.equal(bar.length, 18);
  assert.match(bar, /●/);
  assert.match(bar, /━/);
});

test("formatClock formats mm:ss and h:mm:ss", () => {
  assert.equal(__testing.formatClock(65_000), "1:05");
  assert.equal(__testing.formatClock(3_661_000), "1:01:01");
});

test("renderError includes message", () => {
  const lines = renderError("network down", theme);
  assert.match(lines[0], /Spotify: network down/);
});

test("ageText formats seconds", () => {
  assert.equal(__testing.ageText(1_700_000_000_000, 1_700_000_045_000), "updated 45s ago");
});
