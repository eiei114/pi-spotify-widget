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

// East Asian wide and fullwidth ranges: these take two terminal columns.
const WIDE_RANGES: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f],
  [0x2e80, 0x303e],
  [0x3041, 0x33ff],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xa000, 0xa4cf],
  [0xa960, 0xa97f],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe10, 0xfe19],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x1f300, 0x1f64f],
  [0x1f680, 0x1f6ff],
  [0x1f900, 0x1f9ff],
  [0x1fa70, 0x1faff],
  [0x20000, 0x2fffd],
  [0x30000, 0x3fffd],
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
  let width = 0;
  for (const char of cluster) {
    width = Math.max(width, charWidth(char.codePointAt(0) ?? 0));
  }
  return width;
}

function displayWidth(text: string): number {
  let width = 0;
  for (const { segment } of graphemes.segment(text)) {
    width += clusterWidth(segment);
  }
  return width;
}

function ageText(fetchedAt: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.floor((now - fetchedAt) / 1000));
  return `updated ${seconds}s ago`;
}

function staleHint(stale: boolean, theme: Theme): string {
  return stale ? theme.fg("dim", " (stale)") : "";
}

function truncate(text: string, maxColumns: number): string {
  const trimmed = text.trim();
  if (displayWidth(trimmed) <= maxColumns) return trimmed;
  const budget = Math.max(0, maxColumns - displayWidth(ELLIPSIS));
  let used = 0;
  let end = 0;
  for (const { segment, index } of graphemes.segment(trimmed)) {
    const width = clusterWidth(segment);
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
