import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

async function withApiEnv(fn) {
  const tmpHome = await mkdtemp(join(tmpdir(), "pi-spotify-widget-api-"));
  const previous = {
    PI_SPOTIFY_AGENT_DIR: process.env.PI_SPOTIFY_AGENT_DIR,
    PI_SPOTIFY_CLIENT_ID: process.env.PI_SPOTIFY_CLIENT_ID,
  };

  process.env.PI_SPOTIFY_AGENT_DIR = tmpHome;
  process.env.PI_SPOTIFY_CLIENT_ID = "test-client-id";

  try {
    const authStore = await import(`../lib/auth-store.ts?dir=${encodeURIComponent(tmpHome)}&t=${Date.now()}`);
    const spotifyApi = await import(`../lib/spotify-api.ts?dir=${encodeURIComponent(tmpHome)}&t=${Date.now()}`);
    const spotifyAuth = await import("../lib/spotify-auth.ts");
    await fn({ authStore, spotifyApi, spotifyAuth });
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(tmpHome, { recursive: true, force: true });
  }
}

const fakeTokens = [
  "fake_access_expired_test_only",
  "fake_access_refreshed_test_only",
  "fake_refresh_test_only",
];

function assertNoTokenLeak(error, tokens = fakeTokens) {
  for (const token of tokens) assert.equal(error.message.includes(token), false);
}

async function assertRejectsWithoutTokenLeak(promise, expectedMessage, tokens = fakeTokens) {
  await assert.rejects(promise, (error) => {
    assert.match(error.message, expectedMessage);
    assertNoTokenLeak(error, tokens);
    return true;
  });
}

function saveFakeAuth(authStore, accessToken = fakeTokens[0]) {
  authStore.saveAuth({
    accessToken,
    refreshToken: fakeTokens[2],
    expiresAt: Date.now() + 3_600_000,
    scope: "user-modify-playback-state user-read-currently-playing",
    updatedAt: new Date().toISOString(),
  });
}

test("fetchCurrentlyPlaying returns null when unauthenticated", async () => {
  await withApiEnv(async ({ spotifyApi }) => {
    const result = await spotifyApi.fetchCurrentlyPlaying({
      fetchFn: async () => {
        throw new Error("fetch should not be called without auth");
      },
    });
    assert.equal(result, null);
  });
});

test("fetchCurrentlyPlaying maps playing response", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    authStore.saveAuth({
      accessToken: "fake_access_valid_test_only",
      refreshToken: "fake_refresh_valid_test_only",
      expiresAt: Date.now() + 3_600_000,
      scope: "user-read-playback-state user-read-currently-playing",
      updatedAt: new Date().toISOString(),
    });

    const fetchFn = async (url, init) => {
      assert.match(String(url), /\/me\/player\/currently-playing$/);
      assert.equal(init?.headers?.Authorization, "Bearer fake_access_valid_test_only");
      return new Response(JSON.stringify({
        is_playing: true,
        item: { name: "Live Track", artists: [{ name: "Live Artist" }] },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    };

    const raw = await spotifyApi.fetchCurrentlyPlaying({ fetchFn });
    assert.equal(raw?.item?.name, "Live Track");
  });
});

test("fetchCurrentlyPlaying retries once after 401 refresh", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    authStore.saveAuth({
      accessToken: "fake_access_expired_test_only",
      refreshToken: "fake_refresh_valid_test_only",
      expiresAt: Date.now() + 3_600_000,
      scope: "scope",
      updatedAt: new Date().toISOString(),
    });

    let playerCalls = 0;
    let tokenCalls = 0;

    const fetchFn = async (url, init) => {
      if (String(url).includes("/api/token")) {
        tokenCalls += 1;
        return new Response(JSON.stringify({
          access_token: "fake_access_refreshed_test_only",
          expires_in: 3600,
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }

      playerCalls += 1;
      const auth = init?.headers?.Authorization;
      if (auth === "Bearer fake_access_expired_test_only") {
        return new Response("unauthorized", { status: 401 });
      }
      if (auth === "Bearer fake_access_refreshed_test_only") {
        return new Response(JSON.stringify({
          is_playing: false,
          item: { name: "After Refresh", artists: [{ name: "Artist" }] },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("unexpected auth", { status: 500 });
    };

    const raw = await spotifyApi.fetchCurrentlyPlaying({ fetchFn });
    assert.equal(tokenCalls, 1);
    assert.equal(playerCalls, 2);
    assert.equal(raw?.item?.name, "After Refresh");
    assert.equal(authStore.loadAuth()?.accessToken, "fake_access_refreshed_test_only");
  });
});

test("fetchCurrentlyPlaying treats 204 as idle", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    authStore.saveAuth({
      accessToken: "fake_access_valid_test_only",
      refreshToken: "fake_refresh_valid_test_only",
      expiresAt: Date.now() + 3_600_000,
      scope: "scope",
      updatedAt: new Date().toISOString(),
    });

    const fetchFn = async () => new Response(null, { status: 204 });
    const raw = await spotifyApi.fetchCurrentlyPlaying({ fetchFn });
    assert.equal(raw, null);
  });
});

test("skipToNext calls player next endpoint", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    authStore.saveAuth({
      accessToken: "fake_access_valid_test_only",
      refreshToken: "fake_refresh_valid_test_only",
      expiresAt: Date.now() + 3_600_000,
      scope: "user-modify-playback-state",
      updatedAt: new Date().toISOString(),
    });

    let called = false;
    const fetchFn = async (url, init) => {
      if (String(url).includes("/me/player/next")) {
        called = true;
        assert.equal(init?.method, "POST");
        return new Response(null, { status: 204 });
      }
      throw new Error(`unexpected url ${url}`);
    };

    await spotifyApi.skipToNext({ fetchFn });
    assert.equal(called, true);
  });
});

test("pausePlayback surfaces no active device on 403", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    authStore.saveAuth({
      accessToken: "fake_access_valid_test_only",
      refreshToken: "fake_refresh_valid_test_only",
      expiresAt: Date.now() + 3_600_000,
      scope: "user-modify-playback-state",
      updatedAt: new Date().toISOString(),
    });

    const fetchFn = async () => new Response("forbidden", { status: 403 });
    await assertRejectsWithoutTokenLeak(
      spotifyApi.pausePlayback({ fetchFn }),
      /Spotify pause failed: no active device\./,
      ["fake_access_valid_test_only", "fake_refresh_valid_test_only"],
    );
  });
});

test("spotifyUrlToTrackUri parses open.spotify.com URL", async () => {
  const { spotifyUrlToTrackUri } = await import("../lib/spotify-api.ts");
  assert.equal(
    spotifyUrlToTrackUri("https://open.spotify.com/track/abc123"),
    "spotify:track:abc123",
  );
});

test("spotifyUrlToTrackUri parses track URLs with query params and localized intl paths", async () => {
  const { spotifyUrlToTrackUri } = await import("../lib/spotify-api.ts");
  assert.equal(
    spotifyUrlToTrackUri("https://open.spotify.com/track/6rqhFgbbKwnb9MLmUQDhG6?si=abc123"),
    "spotify:track:6rqhFgbbKwnb9MLmUQDhG6",
  );
  assert.equal(
    spotifyUrlToTrackUri("https://open.spotify.com/intl-ja/track/6rqhFgbbKwnb9MLmUQDhG6?si=abc123"),
    "spotify:track:6rqhFgbbKwnb9MLmUQDhG6",
  );
  assert.equal(
    spotifyUrlToTrackUri("https://open.spotify.com/intl-de/track/6rqhFgbbKwnb9MLmUQDhG6?si=abc123&context=spotify%3Aplaylist"),
    "spotify:track:6rqhFgbbKwnb9MLmUQDhG6",
  );
  assert.equal(
    spotifyUrlToTrackUri("spotify:track:6rqhFgbbKwnb9MLmUQDhG6"),
    "spotify:track:6rqhFgbbKwnb9MLmUQDhG6",
  );
});

test("spotifyUrlToTrackUri rejects non-track links, arbitrary text, and empty input", async () => {
  const { spotifyUrlToTrackUri } = await import("../lib/spotify-api.ts");
  for (const value of [
    "spotify:episode:512ojhOuo1ktJprKbVcKyQ",
    "https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy",
    "https://open.spotify.com/intl-ja/album/4aawyAB9vmqN3uQ7FjRGTy",
    "not a spotify link",
    "",
  ]) {
    assert.throws(
      () => spotifyUrlToTrackUri(value),
      { message: "Could not parse Spotify track URL or URI." },
    );
  }
});

test("playTrackUri rejects anything that is not a spotify:track: URI before any fetch", async () => {
  const { playTrackUri } = await import("../lib/spotify-api.ts");
  await assert.rejects(
    playTrackUri("spotify:episode:512ojhOuo1ktJprKbVcKyQ", {
      fetchFn: async () => {
        throw new Error("fetch must not run for a non-track URI");
      },
    }),
    { message: "Expected a Spotify track URI like spotify:track:... or pass a track URL via /spotify:play-uri." },
  );
});

test("fetchCurrentlyPlaying treats 404 and 204 as idle and updates last-fetch time", async () => {
  await withApiEnv(async ({ authStore, spotifyApi, spotifyAuth }) => {
    saveFakeAuth(authStore, "fake_access_idle_test_only");
    const originalDateNow = Date.now;
    let expectedTimestamp = originalDateNow() + 1_000;
    Date.now = () => expectedTimestamp;

    try {
      for (const status of [404, 204]) {
        spotifyAuth.setLastFetchAt(null);
        const raw = await spotifyApi.fetchCurrentlyPlaying({
          fetchFn: async () => new Response(null, { status }),
        });
        assert.equal(raw, null);
        assert.equal(spotifyAuth.getLastFetchAt(), expectedTimestamp);
        expectedTimestamp += 1_000;
      }
    } finally {
      Date.now = originalDateNow;
    }
  });
});

test("fetchCurrentlyPlaying swallows a failed refresh after 401", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    saveFakeAuth(authStore, "fake_access_refresh_failure_test_only");
    let playerCalls = 0;
    let tokenCalls = 0;

    const raw = await spotifyApi.fetchCurrentlyPlaying({
      fetchFn: async (url) => {
        if (String(url).includes("/api/token")) {
          tokenCalls += 1;
          return new Response("fake_access_refresh_failure_test_only", { status: 500 });
        }
        playerCalls += 1;
        return new Response("unauthorized", { status: 401 });
      },
    });

    assert.equal(raw, null);
    assert.equal(playerCalls, 1);
    assert.equal(tokenCalls, 1);
  });
});

test("fetchCurrentlyPlaying reports HTTP 500 without leaking tokens", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    const accessToken = "fake_access_http_500_test_only";
    saveFakeAuth(authStore, accessToken);
    await assert.rejects(
      spotifyApi.fetchCurrentlyPlaying({
        fetchFn: async () => new Response("request failed", { status: 500 }),
      }),
      (error) => {
        assert.equal(error.message, "Spotify currently-playing request failed (HTTP 500)");
        assertNoTokenLeak(error, [accessToken, fakeTokens[2]]);
        return true;
      },
    );
  });
});

test("fetchCurrentlyPlaying parses, defaults, and clamps Retry-After on HTTP 429", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    const accessToken = "fake_access_http_429_test_only";
    saveFakeAuth(authStore, accessToken);
    const originalDateNow = Date.now;

    // Fixed clocks keep HTTP-date cases deterministic: the header is an
    // IMF-fixdate one minute after `futureNow` and one minute before `pastNow`.
    const futureNow = Date.parse("Wed, 21 Oct 2026 07:27:00 GMT");
    const pastNow = Date.parse("Wed, 21 Oct 2026 07:29:00 GMT");

    try {
      for (const { header, expectedMs, now } of [
        { header: "7", expectedMs: 7_000 },
        { header: null, expectedMs: 30_000 },
        { header: "999999", expectedMs: 120_000 },
        { header: "-7", expectedMs: 1_000 },
        { header: "not-a-number", expectedMs: 30_000 },
        { header: "Wed, 21 Oct 2026 07:28:00 GMT", expectedMs: 60_000, now: futureNow },
        { header: "Wed, 21 Oct 2026 07:28:00 GMT", expectedMs: 1_000, now: pastNow },
        { header: "Wed, 21 Oct 2099 07:28:00 GMT", expectedMs: 120_000, now: pastNow },
        { header: "Wed, 21 Oct 2026 07:28:00 GMT", expectedMs: 120_000, now: futureNow - 86_400_000 },
      ]) {
        if (now === undefined) {
          Date.now = originalDateNow;
        } else {
          Date.now = () => now;
        }

        await assert.rejects(
          spotifyApi.fetchCurrentlyPlaying({
            fetchFn: async () => new Response("private response body", {
              status: 429,
              headers: header === null ? {} : { "Retry-After": header },
            }),
          }),
          (error) => {
            assert.ok(error instanceof spotifyApi.SpotifyRateLimitError);
            assert.equal(error.name, "SpotifyRateLimitError");
            assert.equal(error.retryAfterMs, expectedMs);
            assert.equal(error.message, "Spotify currently-playing request failed (HTTP 429)");
            assertNoTokenLeak(error, [accessToken, fakeTokens[2]]);
            assert.equal(error.message.includes(header ?? "private response body"), false);
            return true;
          },
        );
      }
    } finally {
      Date.now = originalDateNow;
    }
  });
});

test("fetchCurrentlyPlaying does not retry a second 401", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    saveFakeAuth(authStore, fakeTokens[0]);
    let playerCalls = 0;
    let tokenCalls = 0;

    await assertRejectsWithoutTokenLeak(
      spotifyApi.fetchCurrentlyPlaying({
        fetchFn: async (url) => {
          if (String(url).includes("/api/token")) {
            tokenCalls += 1;
            return new Response(JSON.stringify({
              access_token: fakeTokens[1],
              expires_in: 3600,
            }), { status: 200, headers: { "Content-Type": "application/json" } });
          }
          playerCalls += 1;
          return new Response("unauthorized", { status: 401 });
        },
      }),
      /Spotify currently-playing request failed \(HTTP 401\)/,
    );

    assert.equal(playerCalls, 2);
    assert.equal(tokenCalls, 1);
  });
});

const playbackControls = [
  {
    name: "skipToNext",
    action: "skip to next track",
    method: "POST",
    path: "/me/player/next",
    invoke: (api, options) => api.skipToNext(options),
    body: undefined,
  },
  {
    name: "skipToPrevious",
    action: "skip to previous track",
    method: "POST",
    path: "/me/player/previous",
    invoke: (api, options) => api.skipToPrevious(options),
    body: undefined,
  },
  {
    name: "pausePlayback",
    action: "pause",
    method: "PUT",
    path: "/me/player/pause",
    invoke: (api, options) => api.pausePlayback(options),
    body: undefined,
  },
  {
    name: "resumePlayback",
    action: "resume",
    method: "PUT",
    path: "/me/player/play",
    invoke: (api, options) => api.resumePlayback(options),
    body: "{}",
  },
];

for (const control of playbackControls) {
  test(`${control.name} retries once with the refreshed token and sends the expected request`, async () => {
    await withApiEnv(async ({ authStore, spotifyApi }) => {
      saveFakeAuth(authStore, fakeTokens[0]);
      const requests = [];
      let tokenCalls = 0;

      const fetchFn = async (url, init) => {
        if (String(url).includes("/api/token")) {
          tokenCalls += 1;
          return new Response(JSON.stringify({
            access_token: fakeTokens[1],
            expires_in: 3600,
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        }

        requests.push({ url: String(url), init });
        return new Response(null, { status: requests.length === 1 ? 401 : 204 });
      };

      await control.invoke(spotifyApi, { fetchFn });

      assert.equal(tokenCalls, 1);
      assert.equal(requests.length, 2);
      for (const [index, { url, init }] of requests.entries()) {
        assert.equal(url, `https://api.spotify.com/v1${control.path}`);
        assert.equal(init.method, control.method);
        assert.equal(
          init.headers.Authorization,
          `Bearer ${index === 0 ? fakeTokens[0] : fakeTokens[1]}`,
        );
        if (control.body === undefined) {
          assert.equal(init.headers["Content-Type"], undefined);
          assert.equal(init.body, undefined);
        } else {
          assert.equal(init.headers["Content-Type"], "application/json");
          assert.equal(init.body, control.body);
        }
      }
    });
  });
}

test("playback control returns login guidance when auth disappears after a 401", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    const accessToken = "fake_access_removed_after_401_test_only";
    saveFakeAuth(authStore, accessToken);
    const requests = [];
    await assertRejectsWithoutTokenLeak(
      spotifyApi.skipToNext({
        fetchFn: async (url, init) => {
          requests.push({
            url: String(url),
            method: init.method,
            authorization: init.headers.Authorization,
          });
          authStore.clearAuth();
          return new Response("unauthorized", { status: 401 });
        },
      }),
      /Spotify is not authenticated\. Run \/spotify:login\./,
      [accessToken, fakeTokens[2]],
    );
    assert.deepEqual(requests, [{
      url: "https://api.spotify.com/v1/me/player/next",
      method: "POST",
      authorization: `Bearer ${accessToken}`,
    }]);
  });
});

test("playback control masks refresh failure and does not leak tokens", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    const accessToken = "fake_access_control_refresh_failure_test_only";
    saveFakeAuth(authStore, accessToken);
    const requests = [];
    await assertRejectsWithoutTokenLeak(
      spotifyApi.skipToPrevious({
        fetchFn: async (url) => {
          requests.push(String(url).includes("/api/token") ? "token" : "player");
          if (String(url).includes("/api/token")) {
            return new Response(accessToken, { status: 503 });
          }
          return new Response("unauthorized", { status: 401 });
        },
      }),
      /Spotify token refresh failed\. Run \/spotify:login again\./,
      [accessToken, fakeTokens[2]],
    );
    assert.deepEqual(requests, ["player", "token"]);
  });
});

test("playback control does not refresh more than once after a second 401", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    saveFakeAuth(authStore, fakeTokens[0]);
    const requests = [];
    await assertRejectsWithoutTokenLeak(
      spotifyApi.skipToNext({
        fetchFn: async (url) => {
          const request = String(url);
          requests.push(request.includes("/api/token") ? "token" : "player");
          if (request.includes("/api/token")) {
            return new Response(JSON.stringify({
              access_token: fakeTokens[1],
              expires_in: 3600,
            }), { status: 200, headers: { "Content-Type": "application/json" } });
          }
          return new Response("unauthorized", { status: 401 });
        },
      }),
      /Spotify skip to next track failed \(HTTP 401\)\./,
    );
    assert.deepEqual(requests, ["player", "token", "player"]);
    assert.equal(requests.filter((request) => request === "player").length, 2);
    assert.equal(requests.filter((request) => request === "token").length, 1);
  });
});

test("playback control rejects unauthenticated starts with login guidance", async () => {
  await withApiEnv(async ({ spotifyApi }) => {
    let fetchCalls = 0;
    await assertRejectsWithoutTokenLeak(
      spotifyApi.resumePlayback({
        fetchFn: async () => {
          fetchCalls += 1;
          throw new Error("fetch must not run without auth");
        },
      }),
      /Spotify is not authenticated\. Run \/spotify:login\./,
      [],
    );
    assert.equal(fetchCalls, 0);
  });
});

test("parseRetryAfterMs accepts delta-seconds and HTTP-dates under one clamp", async () => {
  const { parseRetryAfterMs } = (await import("../lib/spotify-api.ts")).__testing;
  const fixedNow = Date.parse("Wed, 21 Oct 2026 07:28:00 GMT");

  assert.equal(parseRetryAfterMs(" 7 ", fixedNow), 7_000);
  assert.equal(parseRetryAfterMs("0", fixedNow), 1_000);
  assert.equal(parseRetryAfterMs("-7", fixedNow), 1_000);
  assert.equal(parseRetryAfterMs("999999", fixedNow), 120_000);
  assert.equal(parseRetryAfterMs(null, fixedNow), 30_000);
  assert.equal(parseRetryAfterMs("   ", fixedNow), 30_000);
  assert.equal(parseRetryAfterMs("not-a-number", fixedNow), 30_000);
  assert.equal(parseRetryAfterMs("", fixedNow), 30_000);

  assert.equal(parseRetryAfterMs("Wed, 21 Oct 2026 07:29:00 GMT", fixedNow), 60_000);
  assert.equal(parseRetryAfterMs("Wed, 21 Oct 2026 07:31:00 GMT", fixedNow), 120_000);
  assert.equal(parseRetryAfterMs("Wed, 21 Oct 2026 06:00:00 GMT", fixedNow), 1_000);
  assert.equal(parseRetryAfterMs("Wed, 21 Oct 2026 07:28:00 GMT", fixedNow), 1_000);
  assert.equal(parseRetryAfterMs("Wed, 21 Oct 2099 07:28:00 GMT", fixedNow), 120_000);
});

test("assertPlaybackControlOk handles success, no-device, and other HTTP statuses", async () => {
  const { assertPlaybackControlOk } = (await import("../lib/spotify-api.ts")).__testing;

  for (const status of [200, 204]) {
    await assert.doesNotReject(assertPlaybackControlOk(new Response(null, { status }), "pause"));
  }

  await assert.rejects(
    assertPlaybackControlOk(new Response(null, { status: 403 }), "skip to previous track"),
    (error) => {
      assert.match(error.message, /Spotify skip to previous track failed: no active device\./);
      return true;
    },
  );

  await assert.rejects(
    assertPlaybackControlOk(new Response(null, { status: 500 }), "resume"),
    (error) => {
      assert.equal(error.message, "Spotify resume failed (HTTP 500).");
      return true;
    },
  );
});

test("assertPlaybackControlOk raises SpotifyRateLimitError without reading the 429 body", async () => {
  const spotifyApi = await import("../lib/spotify-api.ts");
  await assert.rejects(
    spotifyApi.__testing.assertPlaybackControlOk(
      new Response("private response body", { status: 429, headers: { "Retry-After": "7" } }),
      "play track",
    ),
    (error) => {
      assert.ok(error instanceof spotifyApi.SpotifyRateLimitError);
      assert.equal(error.retryAfterMs, 7_000);
      assert.equal(error.message, "Spotify play track is rate limited. Retry in 7s.");
      assert.equal(error.message.includes("private response body"), false);
      return true;
    },
  );
});

/** Every playback 429 must be typed, name the wait, and stay free of secrets and URLs. */
async function assertPlaybackRateLimit(promise, spotifyApi, { action, expectedMs, secrets }) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof spotifyApi.SpotifyRateLimitError);
    assert.equal(error.name, "SpotifyRateLimitError");
    assert.equal(error.retryAfterMs, expectedMs);
    assert.equal(
      error.message,
      `Spotify ${action} is rate limited. Retry in ${Math.ceil(expectedMs / 1_000)}s.`,
    );
    assert.equal(error.message.includes("api.spotify.com"), false);
    for (const secret of secrets) assert.equal(error.message.includes(secret), false);
    return true;
  });
}

test("playback controls map a Retry-After delta-seconds header on HTTP 429 to SpotifyRateLimitError", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    const accessToken = "fake_access_control_429_delta_test_only";
    saveFakeAuth(authStore, accessToken);
    for (const control of playbackControls) {
      await assertPlaybackRateLimit(
        control.invoke(spotifyApi, {
          fetchFn: async () => new Response("private response body", {
            status: 429,
            headers: { "Retry-After": "30" },
          }),
        }),
        spotifyApi,
        { action: control.action, expectedMs: 30_000, secrets: [accessToken, fakeTokens[2]] },
      );
    }
  });
});

test("playback controls turn an HTTP-date Retry-After into the remaining wait", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    const accessToken = "fake_access_control_429_date_test_only";
    saveFakeAuth(authStore, accessToken);
    const originalDateNow = Date.now;
    // Fixed clock keeps the HTTP-date delta deterministic: the header is one
    // minute after `now`.
    Date.now = () => Date.parse("Wed, 21 Oct 2026 07:27:00 GMT");
    try {
      for (const control of [playbackControls[2], playbackControls[0]]) {
        await assertPlaybackRateLimit(
          control.invoke(spotifyApi, {
            fetchFn: async () => new Response(null, {
              status: 429,
              headers: { "Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT" },
            }),
          }),
          spotifyApi,
          { action: control.action, expectedMs: 60_000, secrets: [accessToken, fakeTokens[2]] },
        );
      }
    } finally {
      Date.now = originalDateNow;
    }
  });
});

test("playback controls fall back to the 30s default when a 429 has no Retry-After", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    const accessToken = "fake_access_control_429_default_test_only";
    saveFakeAuth(authStore, accessToken);
    for (const control of [playbackControls[2], playbackControls[0]]) {
      await assertPlaybackRateLimit(
        control.invoke(spotifyApi, {
          fetchFn: async () => new Response("private response body", { status: 429 }),
        }),
        spotifyApi,
        { action: control.action, expectedMs: 30_000, secrets: [accessToken, fakeTokens[2]] },
      );
    }
  });
});

test("playback controls still resolve on 200 and 204", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    saveFakeAuth(authStore, "fake_access_control_success_test_only");
    for (const status of [200, 204]) {
      for (const control of playbackControls) {
        await assert.doesNotReject(control.invoke(spotifyApi, {
          fetchFn: async () => new Response(null, { status }),
        }));
      }
    }
  });
});

test("playback control surfaces Spotify's own error.message on a 403 restricted device", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    const accessToken = "fake_access_restricted_device_test_only";
    saveFakeAuth(authStore, accessToken);
    await assertRejectsWithoutTokenLeak(
      spotifyApi.pausePlayback({
        fetchFn: async () => new Response(JSON.stringify({
          error: { status: 403, message: "Player command failed: Restriction violated" },
        }), { status: 403, headers: { "Content-Type": "application/json" } }),
      }),
      /^Spotify pause failed \(HTTP 403\): Player command failed: Restriction violated$/,
      [accessToken, fakeTokens[2]],
    );
  });
});

test("playback control surfaces Spotify's own error.message on 404", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    const accessToken = "fake_access_device_not_found_test_only";
    saveFakeAuth(authStore, accessToken);
    await assertRejectsWithoutTokenLeak(
      spotifyApi.skipToNext({
        fetchFn: async () => new Response(JSON.stringify({
          error: { status: 404, message: "Device not found" },
        }), { status: 404, headers: { "Content-Type": "application/json" } }),
      }),
      /^Spotify skip to next track failed \(HTTP 404\): Device not found$/,
      [accessToken, fakeTokens[2]],
    );
  });
});

test("playback control surfaces Spotify's own error.message on 500", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    const accessToken = "fake_access_server_error_test_only";
    saveFakeAuth(authStore, accessToken);
    await assertRejectsWithoutTokenLeak(
      spotifyApi.resumePlayback({
        fetchFn: async () => new Response(JSON.stringify({
          error: { status: 500, message: "Server error" },
        }), { status: 500, headers: { "Content-Type": "application/json" } }),
      }),
      /^Spotify resume failed \(HTTP 500\): Server error$/,
      [accessToken, fakeTokens[2]],
    );
  });
});

test("playback control keeps the exact device hint on a 403 without a body", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    const accessToken = "fake_access_403_no_body_test_only";
    saveFakeAuth(authStore, accessToken);
    await assertRejectsWithoutTokenLeak(
      spotifyApi.playTrackUri("spotify:track:6rqhFgbbKwnb9MLmUQDhG6", {
        fetchFn: async () => new Response(null, { status: 403 }),
      }),
      /^Spotify play track failed: no active device\. Open Spotify on a device and try again\.$/,
      [accessToken, fakeTokens[2]],
    );
  });
});

test("playback control keeps the device hint on a 403 whose JSON has no error.message", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    const accessToken = "fake_access_403_no_message_test_only";
    saveFakeAuth(authStore, accessToken);
    await assertRejectsWithoutTokenLeak(
      spotifyApi.pausePlayback({
        fetchFn: async () => new Response(JSON.stringify({ error: { status: 403 } }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }),
      }),
      /^Spotify pause failed: no active device\. Open Spotify on a device and try again\.$/,
      [accessToken, fakeTokens[2]],
    );
  });
});

test("playback control falls back to the HTTP code for a plain-text body", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    const accessToken = "fake_access_plain_text_body_test_only";
    saveFakeAuth(authStore, accessToken);
    await assertRejectsWithoutTokenLeak(
      spotifyApi.pausePlayback({
        fetchFn: async () => new Response("Restriction violated", { status: 400 }),
      }),
      /^Spotify pause failed \(HTTP 400\)\.$/,
      [accessToken, fakeTokens[2]],
    );
  });
});

test("playback control truncates an oversized error.message to a single bounded line", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    const accessToken = "fake_access_oversized_message_test_only";
    saveFakeAuth(authStore, accessToken);
    const oversized = `${"x".repeat(300)}\r\n${"y".repeat(300)}`;
    await assertRejectsWithoutTokenLeak(
      spotifyApi.skipToPrevious({
        fetchFn: async () => new Response(JSON.stringify({
          error: { status: 400, message: oversized },
        }), { status: 400, headers: { "Content-Type": "application/json" } }),
      }),
      /^Spotify skip to previous track failed \(HTTP 400\): x{160}$/,
      [accessToken, fakeTokens[2]],
    );
  });
});

test("playback control never truncates inside a surrogate pair", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    const accessToken = "fake_access_surrogate_message_test_only";
    saveFakeAuth(authStore, accessToken);
    // 159 ASCII characters put the emoji's high surrogate exactly on the 160th
    // code unit, which the naive slice would report as a lone half pair.
    const withEmoji = `${"x".repeat(159)}\u{1F3B5}${"y".repeat(50)}`;
    await assertRejectsWithoutTokenLeak(
      spotifyApi.pausePlayback({
        fetchFn: async () => new Response(JSON.stringify({
          error: { status: 500, message: withEmoji },
        }), { status: 500, headers: { "Content-Type": "application/json" } }),
      }),
      new RegExp(`^Spotify pause failed \\(HTTP 500\\): x{159}$`),
      [accessToken, fakeTokens[2]],
    );
  });
});

test("playback control collapses newlines inside error.message into spaces", async () => {
  await withApiEnv(async ({ authStore, spotifyApi }) => {
    const accessToken = "fake_access_multiline_message_test_only";
    saveFakeAuth(authStore, accessToken);
    await assertRejectsWithoutTokenLeak(
      spotifyApi.resumePlayback({
        fetchFn: async () => new Response(JSON.stringify({
          error: { status: 403, message: "Player command failed:\r\nPremium required" },
        }), { status: 403, headers: { "Content-Type": "application/json" } }),
      }),
      /^Spotify resume failed \(HTTP 403\): Player command failed: Premium required$/,
      [accessToken, fakeTokens[2]],
    );
  });
});
