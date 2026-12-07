import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import spotifyWidgetExtension, { __testing } from "../extensions/index.ts";
import { authFileExists, getAuthFilePath, saveAuth } from "../lib/auth-store.ts";

const FAKE_ACCESS_TOKEN = "fake_access_logout_test_only";
const FAKE_REFRESH_TOKEN = "fake_refresh_logout_test_only";

function saveFakeAuth() {
  saveAuth({
    accessToken: FAKE_ACCESS_TOKEN,
    refreshToken: FAKE_REFRESH_TOKEN,
    expiresAt: Date.now() + 3_600_000,
    scope: "user-read-currently-playing",
    updatedAt: new Date().toISOString(),
  });
}

async function withLogoutEnv(fn) {
  const agentDir = mkdtempSync(join(tmpdir(), "pi-spotify-widget-logout-"));
  const previousAgentDir = process.env.PI_SPOTIFY_AGENT_DIR;
  process.env.PI_SPOTIFY_AGENT_DIR = agentDir;

  const commands = new Map();
  const messages = [];
  const notifications = [];
  const widgets = [];
  spotifyWidgetExtension({
    on: () => {},
    registerCommand: (name, command) => commands.set(name, command),
    sendMessage: (message) => messages.push(message),
  });
  const ctx = {
    hasUI: true,
    ui: {
      notify: (msg, level) => notifications.push({ msg, level }),
      setWidget: (_id, lines) => widgets.push(lines),
      setStatus: () => {},
      theme: { fg: (_color, text) => text },
    },
  };

  try {
    await fn({ commands, messages, notifications, widgets, ctx });
  } finally {
    __testing.clearAllTimers();
    __testing.resetLastSnapshot();
    if (previousAgentDir === undefined) delete process.env.PI_SPOTIFY_AGENT_DIR;
    else process.env.PI_SPOTIFY_AGENT_DIR = previousAgentDir;
    rmSync(agentDir, { recursive: true, force: true });
  }
}

test("/spotify:logout prints the completion line only after a real removal", async () => {
  await withLogoutEnv(async ({ commands, notifications, ctx }) => {
    saveFakeAuth();
    assert.equal(authFileExists(), true);

    await commands.get("spotify:logout").handler("", ctx);

    assert.equal(authFileExists(), false);
    assert.deepEqual(notifications, [{ msg: "Spotify logout complete.", level: "info" }]);
    for (const { msg } of notifications) {
      assert.ok(!msg.includes(FAKE_ACCESS_TOKEN));
      assert.ok(!msg.includes(FAKE_REFRESH_TOKEN));
    }
  });
});

test("/spotify:logout warns with the file path and OS error when the delete fails", async () => {
  await withLogoutEnv(async ({ commands, messages, notifications, widgets, ctx }) => {
    saveFakeAuth();
    // A non-empty directory at the auth file path makes rmSync fail (ERR_FS_EISDIR)
    // on every platform, simulating a locked credential file.
    const authPath = getAuthFilePath();
    rmSync(authPath);
    mkdirSync(authPath);
    writeFileSync(join(authPath, "locked"), "still here");

    await commands.get("spotify:logout").handler("", ctx);

    assert.equal(authFileExists(), true);
    assert.equal(notifications.length, 1);
    const [{ msg, level }] = notifications;
    assert.equal(level, "warning");
    assert.ok(msg.startsWith("Spotify logout incomplete:"), msg);
    assert.ok(msg.includes(authPath), msg);
    assert.ok(msg.includes("ERR_FS_EISDIR"), msg);
    assert.ok(msg.includes("delete the file manually"), msg);
    assert.ok(!msg.includes("Spotify logout complete."));
    assert.ok(!msg.includes(FAKE_ACCESS_TOKEN));
    assert.ok(!msg.includes(FAKE_REFRESH_TOKEN));
    assert.deepEqual(widgets, [], "a failed logout must not render the signed-out widget");

    await commands.get("spotify:status").handler("", ctx);
    const status = messages.find((message) => message.details?.kind === "status");
    assert.ok(status, "status command output was sent");
    assert.ok(status.content.includes(`auth file: ${authPath} (present but invalid or incomplete)`), status.content);
    assert.ok(!status.content.includes("(missing)"), status.content);
    assert.ok(!status.content.includes(FAKE_ACCESS_TOKEN));
    assert.ok(!status.content.includes(FAKE_REFRESH_TOKEN));
  });
});
