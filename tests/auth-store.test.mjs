import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

async function withAgentDir(fn) {
  const tmpHome = await mkdtemp(join(tmpdir(), "pi-spotify-widget-auth-"));
  const previous = process.env.PI_SPOTIFY_AGENT_DIR;
  process.env.PI_SPOTIFY_AGENT_DIR = tmpHome;

  try {
    const authStore = await import(`../lib/auth-store.ts?dir=${encodeURIComponent(tmpHome)}&t=${Date.now()}`);
    await fn(authStore, tmpHome);
  } finally {
    if (previous === undefined) delete process.env.PI_SPOTIFY_AGENT_DIR;
    else process.env.PI_SPOTIFY_AGENT_DIR = previous;
    await rm(tmpHome, { recursive: true, force: true });
  }
}

test("auth-store save/load/clear round-trip", async () => {
  await withAgentDir(async ({ saveAuth, loadAuth, clearAuth, isConfigured, getAuthFilePath }) => {
    assert.equal(isConfigured(), false);
    assert.equal(loadAuth(), null);

    const record = {
      accessToken: "access_test_token",
      refreshToken: "refresh_test_token",
      expiresAt: Date.now() + 3_600_000,
      scope: "user-read-playback-state user-read-currently-playing",
      updatedAt: new Date().toISOString(),
    };

    saveAuth(record);
    assert.equal(isConfigured(), true);

    const loaded = loadAuth();
    assert.deepEqual(loaded, record);

    const fileContents = await readFile(getAuthFilePath(), "utf8");
    assert.equal(fileContents.includes("access_test_token"), true);
    assert.equal(fileContents.includes("refresh_test_token"), true);

    clearAuth();
    assert.equal(loadAuth(), null);
    assert.equal(isConfigured(), false);
  });
});

test("clearAuth reports success when the auth file is already absent", async () => {
  await withAgentDir(async ({ clearAuth, authFileExists }) => {
    assert.equal(authFileExists(), false);
    assert.deepEqual(clearAuth(), { removed: true });
  });
});

test("clearAuth reports success after a real removal", async () => {
  await withAgentDir(async ({ saveAuth, clearAuth, authFileExists }) => {
    saveAuth({
      accessToken: "access_test_token",
      refreshToken: "refresh_test_token",
      expiresAt: Date.now() + 3_600_000,
      scope: "",
      updatedAt: new Date().toISOString(),
    });
    assert.deepEqual(clearAuth(), { removed: true });
    assert.equal(authFileExists(), false);
  });
});

test("clearAuth returns the OS error instead of swallowing a failed delete", async () => {
  await withAgentDir(async ({ saveAuth, clearAuth, loadAuth, authFileExists }) => {
    const record = {
      accessToken: "access_test_token",
      refreshToken: "refresh_test_token",
      expiresAt: Date.now() + 3_600_000,
      scope: "",
      updatedAt: new Date().toISOString(),
    };
    saveAuth(record);

    const result = clearAuth(() => {
      throw Object.assign(new Error("operation not permitted"), { code: "EPERM" });
    });
    assert.equal(result.removed, false);
    assert.equal(result.error, "EPERM");
    assert.equal(authFileExists(), true);
    assert.deepEqual(loadAuth(), record);
  });
});

test("clearAuth treats a racing ENOENT delete as a successful no-op", async () => {
  await withAgentDir(async ({ saveAuth, clearAuth }) => {
    saveAuth({
      accessToken: "access_test_token",
      refreshToken: "refresh_test_token",
      expiresAt: Date.now() + 3_600_000,
      scope: "",
      updatedAt: new Date().toISOString(),
    });
    const result = clearAuth(() => {
      throw Object.assign(new Error("no such file or directory"), { code: "ENOENT" });
    });
    assert.deepEqual(result, { removed: true });
  });
});

test("clearAuth attempts the delete even when the file is not visible", async () => {
  // existsSync() reports false for any stat error, so it must not short-circuit the
  // delete: an access error has to reach the caller instead of reading as success.
  await withAgentDir(async ({ clearAuth, authFileExists, getAuthFilePath }) => {
    assert.equal(authFileExists(), false);
    const attempts = [];
    const result = clearAuth((file) => {
      attempts.push(file);
      throw Object.assign(new Error("permission denied"), { code: "EACCES" });
    });
    assert.deepEqual(attempts, [getAuthFilePath()]);
    assert.equal(result.removed, false);
    assert.equal(result.error, "EACCES");
  });
});
