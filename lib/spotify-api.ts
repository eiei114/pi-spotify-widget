import { getValidAccessToken, refreshAccessToken, setLastFetchAt } from "./spotify-auth.ts";
import { loadAuth } from "./auth-store.ts";
import { SPOTIFY_API_BASE } from "./spotify-config.ts";
import type { SpotifyCurrentlyPlayingRaw } from "./playback-snapshot.ts";

export interface FetchOptions {
  fetchFn?: typeof fetch;
}

const DEFAULT_RATE_LIMIT_RETRY_MS = 30_000;
const MIN_RATE_LIMIT_RETRY_MS = 1_000;
const MAX_RATE_LIMIT_RETRY_MS = 120_000;
const DELTA_SECONDS = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

function clampRetryDelayMs(delayMs: number): number {
  return Math.min(MAX_RATE_LIMIT_RETRY_MS, Math.max(MIN_RATE_LIMIT_RETRY_MS, delayMs));
}

export class SpotifyRateLimitError extends Error {
  readonly retryAfterMs: number;

  /** `message` stays optional so the currently-playing wording is unchanged. */
  constructor(retryAfterMs: number, message = "Spotify currently-playing request failed (HTTP 429)") {
    super(message);
    this.name = "SpotifyRateLimitError";
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * RFC 9110 `Retry-After` accepts delta-seconds or an HTTP-date.
 * Delta-seconds is tried first so plain numbers keep their current meaning;
 * anything else is parsed as a date and converted to the remaining delay.
 * Unparseable values keep the 30s default, and both branches share the clamp.
 */
function parseRetryAfterMs(header: string | null, now = Date.now()): number {
  const value = header?.trim();
  if (!value) return DEFAULT_RATE_LIMIT_RETRY_MS;

  if (DELTA_SECONDS.test(value)) {
    const seconds = Number(value);
    if (!Number.isFinite(seconds)) return MAX_RATE_LIMIT_RETRY_MS;
    return clampRetryDelayMs(seconds * 1_000);
  }

  const retryAtMs = Date.parse(value);
  if (!Number.isFinite(retryAtMs)) return DEFAULT_RATE_LIMIT_RETRY_MS;
  return clampRetryDelayMs(retryAtMs - now);
}

async function authorizedRequest(
  method: string,
  path: string,
  accessToken: string,
  fetchFn: typeof fetch,
  body?: unknown,
): Promise<Response> {
  const init: RequestInit = {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  };
  if (body !== undefined) {
    init.headers = {
      ...init.headers,
      "Content-Type": "application/json",
    };
    init.body = JSON.stringify(body);
  }
  return fetchFn(`${SPOTIFY_API_BASE}${path}`, init);
}

async function withAuthorizedRetry(
  method: string,
  path: string,
  options: FetchOptions = {},
  body?: unknown,
): Promise<Response> {
  const fetchFn = options.fetchFn ?? fetch;
  let accessToken = await getValidAccessToken({ fetchFn });
  if (!accessToken) {
    throw new Error("Spotify is not authenticated. Run /spotify:login.");
  }

  let res = await authorizedRequest(method, path, accessToken, fetchFn, body);

  if (res.status === 401) {
    const auth = loadAuth();
    if (!auth) {
      throw new Error("Spotify is not authenticated. Run /spotify:login.");
    }
    try {
      const refreshed = await refreshAccessToken(auth, { fetchFn });
      accessToken = refreshed.accessToken;
      res = await authorizedRequest(method, path, accessToken, fetchFn, body);
    } catch {
      throw new Error("Spotify token refresh failed. Run /spotify:login again.");
    }
  }

  return res;
}

const MAX_PLAYBACK_ERROR_MESSAGE_LENGTH = 160;

/**
 * Reads Spotify's own `{ "error": { "message": ... } }` diagnostic from a
 * rejected playback response. Returns null for an empty, unreadable, or
 * non-JSON body, or when `error.message` is missing, so callers keep their
 * existing hints. The text is single-line and bounded so an oversized body
 * cannot flood the widget line.
 */
async function readPlaybackErrorMessage(res: Response): Promise<string | null> {
  let text: string;
  try {
    text = await res.text();
  } catch {
    return null;
  }
  if (!text) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const message = (parsed as { error?: { message?: unknown } } | null)?.error?.message;
  if (typeof message !== "string") return null;

  const singleLine = message.replace(/[\r\n]+/g, " ").trim();
  if (!singleLine) return null;
  if (singleLine.length <= MAX_PLAYBACK_ERROR_MESSAGE_LENGTH) return singleLine;
  // Never cut a surrogate pair in half: a lone high surrogate renders as a
  // replacement glyph in the command output.
  let limit = MAX_PLAYBACK_ERROR_MESSAGE_LENGTH;
  const last = singleLine.charCodeAt(limit - 1);
  if (last >= 0xd800 && last <= 0xdbff) limit -= 1;
  return singleLine.slice(0, limit).trimEnd();
}

/**
 * A throttled command names the wait instead of the bare HTTP code, so the user
 * (or agent) does not re-press it inside the throttle window. Seconds round up:
 * a 1.5s `Retry-After` must not read as "Retry in 1s". Only the action and the
 * delay go into the text, never a token or the request URL.
 */
function playbackRateLimitMessage(action: string, retryAfterMs: number): string {
  return `Spotify ${action} is rate limited. Retry in ${Math.ceil(retryAfterMs / 1_000)}s.`;
}

async function assertPlaybackControlOk(res: Response, action: string): Promise<void> {
  if (res.status === 204 || res.status === 200) return;
  // Checked before the body read: the wait comes from the header, and the
  // surfaced message stays free of whatever Spotify puts in a 429 body.
  if (res.status === 429) {
    const retryAfterMs = parseRetryAfterMs(res.headers.get("Retry-After"));
    throw new SpotifyRateLimitError(retryAfterMs, playbackRateLimitMessage(action, retryAfterMs));
  }
  const detail = await readPlaybackErrorMessage(res);
  if (detail) {
    throw new Error(`Spotify ${action} failed (HTTP ${res.status}): ${detail}`);
  }
  if (res.status === 403) {
    throw new Error(`Spotify ${action} failed: no active device. Open Spotify on a device and try again.`);
  }
  throw new Error(`Spotify ${action} failed (HTTP ${res.status}).`);
}

export async function fetchCurrentlyPlaying(
  options: FetchOptions = {},
): Promise<SpotifyCurrentlyPlayingRaw | null> {
  const fetchFn = options.fetchFn ?? fetch;
  const accessToken = await getValidAccessToken({ fetchFn });
  if (!accessToken) return null;

  let res = await authorizedRequest("GET", "/me/player/currently-playing", accessToken, fetchFn);

  if (res.status === 401) {
    const auth = loadAuth();
    if (!auth) return null;
    try {
      const refreshed = await refreshAccessToken(auth, { fetchFn });
      res = await authorizedRequest("GET", "/me/player/currently-playing", refreshed.accessToken, fetchFn);
    } catch {
      return null;
    }
  }

  if (res.status === 204 || res.status === 404) {
    setLastFetchAt(Date.now());
    return null;
  }

  if (res.status === 429) {
    throw new SpotifyRateLimitError(parseRetryAfterMs(res.headers.get("Retry-After")));
  }

  if (!res.ok) {
    throw new Error(`Spotify currently-playing request failed (HTTP ${res.status})`);
  }

  const raw = await res.json() as SpotifyCurrentlyPlayingRaw;
  setLastFetchAt(Date.now());
  return raw;
}

export async function skipToNext(options: FetchOptions = {}): Promise<void> {
  const res = await withAuthorizedRetry("POST", "/me/player/next", options);
  await assertPlaybackControlOk(res, "skip to next track");
}

export async function skipToPrevious(options: FetchOptions = {}): Promise<void> {
  const res = await withAuthorizedRetry("POST", "/me/player/previous", options);
  await assertPlaybackControlOk(res, "skip to previous track");
}

export async function pausePlayback(options: FetchOptions = {}): Promise<void> {
  const res = await withAuthorizedRetry("PUT", "/me/player/pause", options);
  await assertPlaybackControlOk(res, "pause");
}

export async function resumePlayback(options: FetchOptions = {}): Promise<void> {
  const res = await withAuthorizedRetry("PUT", "/me/player/play", options, {});
  await assertPlaybackControlOk(res, "resume");
}

export async function playTrackUri(trackUri: string, options: FetchOptions = {}): Promise<void> {
  const uri = trackUri.trim();
  if (!uri.startsWith("spotify:track:")) {
    throw new Error("Expected a Spotify track URI like spotify:track:... or pass a track URL via /spotify:play-uri.");
  }
  const res = await withAuthorizedRetry("PUT", "/me/player/play", options, { uris: [uri] });
  await assertPlaybackControlOk(res, "play track");
}

export function spotifyUrlToTrackUri(urlOrUri: string): string {
  const value = urlOrUri.trim();
  if (value.startsWith("spotify:track:")) return value;
  const match = value.match(/open\.spotify\.com\/(?:intl-[A-Za-z-]+\/)?track\/([A-Za-z0-9]+)/);
  if (match?.[1]) return `spotify:track:${match[1]}`;
  throw new Error("Could not parse Spotify track URL or URI.");
}

export const __testing = {
  authorizedRequest,
  assertPlaybackControlOk,
  withAuthorizedRetry,
  parseRetryAfterMs,
};
