import type { PlaybackSnapshot } from "./playback-snapshot.ts";

type ThemeColor = "accent" | "dim" | "muted" | "success" | "error";
type Theme = {
  fg: (color: ThemeColor, text: string) => string;
};

const defaultTheme: Theme = {
  fg: (_color, text) => text,
};

const SEEK_BAR_WIDTH = 18;
const MAX_META_COLUMNS = 48;
const ELLIPSIS = "…";

// Unicode East Asian Width "W" and "F" ranges (EastAsianWidth-17.0.0.txt,
// adjacent ranges merged): these take two terminal columns.
const WIDE_RANGES: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f], [0x231a, 0x231b], [0x2329, 0x232a], [0x23e9, 0x23ec],
  [0x23f0, 0x23f0], [0x23f3, 0x23f3], [0x25fd, 0x25fe], [0x2614, 0x2615],
  [0x2630, 0x2637], [0x2648, 0x2653], [0x267f, 0x267f], [0x268a, 0x268f],
  [0x2693, 0x2693], [0x26a1, 0x26a1], [0x26aa, 0x26ab], [0x26bd, 0x26be],
  [0x26c4, 0x26c5], [0x26ce, 0x26ce], [0x26d4, 0x26d4], [0x26ea, 0x26ea],
  [0x26f2, 0x26f3], [0x26f5, 0x26f5], [0x26fa, 0x26fa], [0x26fd, 0x26fd],
  [0x2705, 0x2705], [0x270a, 0x270b], [0x2728, 0x2728], [0x274c, 0x274c],
  [0x274e, 0x274e], [0x2753, 0x2755], [0x2757, 0x2757], [0x2795, 0x2797],
  [0x27b0, 0x27b0], [0x27bf, 0x27bf], [0x2b1b, 0x2b1c], [0x2b50, 0x2b50],
  [0x2b55, 0x2b55], [0x2e80, 0x2e99], [0x2e9b, 0x2ef3], [0x2f00, 0x2fd5],
  [0x2ff0, 0x303e], [0x3041, 0x3096], [0x3099, 0x30ff], [0x3105, 0x312f],
  [0x3131, 0x318e], [0x3190, 0x31e5], [0x31ef, 0x321e], [0x3220, 0x3247],
  [0x3250, 0xa48c], [0xa490, 0xa4c6], [0xa960, 0xa97c], [0xac00, 0xd7a3],
  [0xf900, 0xfaff], [0xfe10, 0xfe19], [0xfe30, 0xfe52], [0xfe54, 0xfe66],
  [0xfe68, 0xfe6b], [0xff01, 0xff60], [0xffe0, 0xffe6], [0x16fe0, 0x16fe4],
  [0x16ff0, 0x16ff6], [0x17000, 0x18cd5], [0x18cff, 0x18d1e], [0x18d80, 0x18df2],
  [0x1aff0, 0x1aff3], [0x1aff5, 0x1affb], [0x1affd, 0x1affe], [0x1b000, 0x1b122],
  [0x1b132, 0x1b132], [0x1b150, 0x1b152], [0x1b155, 0x1b155], [0x1b164, 0x1b167],
  [0x1b170, 0x1b2fb], [0x1d300, 0x1d356], [0x1d360, 0x1d376], [0x1f004, 0x1f004],
  [0x1f0cf, 0x1f0cf], [0x1f18e, 0x1f18e], [0x1f191, 0x1f19a], [0x1f200, 0x1f202],
  [0x1f210, 0x1f23b], [0x1f240, 0x1f248], [0x1f250, 0x1f251], [0x1f260, 0x1f265],
  [0x1f300, 0x1f320], [0x1f32d, 0x1f335], [0x1f337, 0x1f37c], [0x1f37e, 0x1f393],
  [0x1f3a0, 0x1f3ca], [0x1f3cf, 0x1f3d3], [0x1f3e0, 0x1f3f0], [0x1f3f4, 0x1f3f4],
  [0x1f3f8, 0x1f43e], [0x1f440, 0x1f440], [0x1f442, 0x1f4fc], [0x1f4ff, 0x1f53d],
  [0x1f54b, 0x1f54e], [0x1f550, 0x1f567], [0x1f57a, 0x1f57a], [0x1f595, 0x1f596],
  [0x1f5a4, 0x1f5a4], [0x1f5fb, 0x1f64f], [0x1f680, 0x1f6c5], [0x1f6cc, 0x1f6cc],
  [0x1f6d0, 0x1f6d2], [0x1f6d5, 0x1f6d8], [0x1f6dc, 0x1f6df], [0x1f6eb, 0x1f6ec],
  [0x1f6f4, 0x1f6fc], [0x1f7e0, 0x1f7eb], [0x1f7f0, 0x1f7f0], [0x1f90c, 0x1f93a],
  [0x1f93c, 0x1f945], [0x1f947, 0x1f9ff], [0x1fa70, 0x1fa7c], [0x1fa80, 0x1fa8a],
  [0x1fa8e, 0x1fac6], [0x1fac8, 0x1fac8], [0x1facd, 0x1fadc], [0x1fadf, 0x1faea],
  [0x1faef, 0x1faf8], [0x20000, 0x2fffd], [0x30000, 0x3fffd],
];

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function charWidth(codePoint: number): number {
  return WIDE_RANGES.some(([start, end]) => codePoint >= start && codePoint <= end) ? 2 : 1;
}

function clusterWidth(cluster: string): number {
  // A cluster is as wide as its widest code point, so combining marks and ZWJ
  // sequences add no columns of their own. U+FE0F selects the emoji
  // presentation, which terminals draw two columns wide.
  if (cluster.includes("\ufe0f")) return 2;
  // A regional-indicator pair is one flag, drawn two columns wide, though each
  // of its two code points is narrow on its own.
  if (cluster.length >= 4 && /^\p{Regional_Indicator}\p{Regional_Indicator}$/u.test(cluster)) return 2;
  let width = 0;
  for (const char of cluster) {
    width = Math.max(width, charWidth(char.codePointAt(0) ?? 0));
  }
  return width;
}

// A surrogate code point is only legitimate inside a pair; unpaired, it renders
// as a replacement glyph of its own.
const UNPAIRED_SURROGATE = /\p{Surrogate}/u;

function displayWidthOfCluster(cluster: string): number {
  return UNPAIRED_SURROGATE.test(cluster) ? 1 : clusterWidth(cluster);
}

function displayWidth(text: string): number {
  let width = 0;
  for (const { segment } of graphemes.segment(text)) {
    width += displayWidthOfCluster(segment);
  }
  return width;
}

/** Drop unpaired surrogate halves so nothing downstream shows a replacement glyph. */
function dropUnpairedSurrogates(text: string): string {
  return text.replace(/\p{Surrogate}/gu, "");
}

function ageText(fetchedAt: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.floor((now - fetchedAt) / 1000));
  return `updated ${seconds}s ago`;
}

function staleHint(stale: boolean, theme: Theme): string {
  return stale ? theme.fg("dim", " (stale)") : "";
}

function truncate(text: string, maxColumns: number): string {
  const trimmed = dropUnpairedSurrogates(text.trim());
  if (displayWidth(trimmed) <= maxColumns) return trimmed;
  const budget = Math.max(0, maxColumns - displayWidth(ELLIPSIS));
  let used = 0;
  let end = 0;
  for (const { segment, index } of graphemes.segment(trimmed)) {
    const width = displayWidthOfCluster(segment);
    if (used + width > budget) break;
    used += width;
    end = index + segment.length;
  }
  return `${trimmed.slice(0, end)}${ELLIPSIS}`;
}

export function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const sec = seconds.toString().padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, "0")}:${sec}`;
  }
  return `${minutes}:${sec}`;
}

export function effectiveProgressMs(snapshot: PlaybackSnapshot, now = Date.now()): number | undefined {
  if (typeof snapshot.progressMs !== "number" || !Number.isFinite(snapshot.progressMs)) {
    return undefined;
  }
  const progress = snapshot.isPlaying
    ? snapshot.progressMs + Math.max(0, now - snapshot.fetchedAt)
    : Math.max(0, snapshot.progressMs);
  if (typeof snapshot.durationMs === "number" && snapshot.durationMs > 0) {
    return Math.min(snapshot.durationMs, progress);
  }
  return progress;
}

export function renderSeekBar(
  progressMs: number,
  durationMs: number,
  options?: { width?: number; isPlaying?: boolean },
): string {
  const width = options?.width ?? SEEK_BAR_WIDTH;
  const headChar = options?.isPlaying === false ? "◆" : "●";

  if (durationMs <= 0) return "─".repeat(width);

  const ratio = Math.min(1, Math.max(0, progressMs / durationMs));
  const head = Math.min(width - 1, Math.round(ratio * (width - 1)));
  const chars: string[] = [];
  for (let i = 0; i < width; i += 1) {
    if (i < head) chars.push("━");
    else if (i === head) chars.push(headChar);
    else chars.push("─");
  }
  return chars.join("");
}

export function renderProgressLine(snapshot: PlaybackSnapshot, now = Date.now()): string | null {
  const progressMs = effectiveProgressMs(snapshot, now);
  if (progressMs === undefined) return null;

  const current = formatClock(progressMs);
  if (typeof snapshot.durationMs !== "number" || snapshot.durationMs <= 0) {
    return `${current} elapsed`;
  }

  const bar = renderSeekBar(progressMs, snapshot.durationMs, { isPlaying: snapshot.isPlaying });
  return `${current} ${bar} ${formatClock(snapshot.durationMs)}`;
}

export function renderNoAuth(theme: Theme = defaultTheme): string[] {
  return [theme.fg("dim", "♫ Run /spotify:login")];
}

export function renderIdle(snapshot: PlaybackSnapshot | null, theme: Theme = defaultTheme, options?: { stale?: boolean; now?: number }): string[] {
  const stale = options?.stale ?? false;
  return [theme.fg("dim", `♫ Nothing playing${stale ? " (stale)" : ""}`)];
}

export function renderSnapshot(snapshot: PlaybackSnapshot, theme: Theme = defaultTheme, options?: { stale?: boolean; now?: number }): string[] {
  const now = options?.now ?? Date.now();
  const stale = options?.stale ?? false;
  const icon = snapshot.isPlaying ? "▶" : "⏸";
  const meta = truncate(`${snapshot.track} — ${snapshot.artist}`, MAX_META_COLUMNS);
  const progressLine = renderProgressLine(snapshot, now);

  const lines = [theme.fg("accent", `♫ ${icon} ${meta}${staleHint(stale, theme)}`)];
  if (progressLine) {
    lines.push(theme.fg("muted", progressLine));
  }
  return lines;
}

export function renderError(message: string, theme: Theme = defaultTheme): string[] {
  return [theme.fg("error", `♫ Spotify: ${message}`)];
}

export const __testing = {
  ageText,
  displayWidth,
  effectiveProgressMs,
  formatClock,
  renderProgressLine,
  renderSeekBar,
  truncate,
};
