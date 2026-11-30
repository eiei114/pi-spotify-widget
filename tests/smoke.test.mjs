import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));

function runNpm(args, options = {}) {
  const npmExecPath = process.env.npm_execpath;
  const command = npmExecPath ? process.execPath : process.platform === "win32" ? "npm.cmd" : "npm";
  const commandArgs = npmExecPath ? [npmExecPath, ...args] : args;
  const result = spawnSync(command, commandArgs, {
    cwd: packageRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    shell: !npmExecPath && process.platform === "win32",
    ...options,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout || "npm command failed");
  return result.stdout;
}

const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));

test("package declares pi resources", () => {
  assert.deepEqual(packageJson.pi.extensions, ["./extensions"]);
  assert.deepEqual(packageJson.pi.skills, ["./skills/spotify-playback"]);
  assert.equal(packageJson.pi.prompts, undefined);
  assert.equal(packageJson.pi.themes, undefined);
});

test("package is discoverable as a Pi package", () => {
  assert.ok(packageJson.keywords.includes("pi-package"));
});

test("package uses public publish config", () => {
  assert.equal(packageJson.publishConfig.access, "public");
});

test("README release command defers tagging to auto-release workflow", async () => {
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  const releaseSection = readme.split("## Release")[1]?.split("## ")[0] ?? "";
  assert.match(releaseSection, /npm version patch --no-git-tag-version/);
  assert.doesNotMatch(releaseSection, /^npm version patch$/m);
});

test("README pinned install example matches current package version", async () => {
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  const version = packageJson.version;
  assert.match(
    readme,
    new RegExp(
      `^pi install npm:pi-spotify-widget@${version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
      "m",
    ),
  );
});

test("examples include the supported Client ID environment variable in PowerShell", async () => {
  const examples = await readFile(new URL("../docs/examples.md", import.meta.url), "utf8");
  assert.match(examples, /\$env:PI_SPOTIFY_CLIENT_ID\s*=\s*"your_client_id_here"/);
});

test("CHANGELOG documents the current package version as released", async () => {
  const changelog = await readFile(new URL("../CHANGELOG.md", import.meta.url), "utf8");
  const version = packageJson.version;
  assert.match(changelog, new RegExp(`^## \\[${version.replace(/\./g, "\\.")}\\]`, "m"));
  const unreleased = changelog.split("## Unreleased")[1]?.split(/^## \[/m)[0] ?? "";
  assert.doesNotMatch(unreleased, new RegExp(`\\b${version.replace(/\./g, "\\.")}\\b`));
});

test("curated SDK smoke report is portable and free of machine-local paths", async () => {
  const report = JSON.parse(await readFile(new URL("../docs/verification/pi-sdk-smoke.json", import.meta.url), "utf8"));
  const sdkVersions = Object.values(report.sdk_versions);
  assert.deepEqual(
    sdkVersions,
    sdkVersions.map(() => packageJson.devDependencies["@earendil-works/pi-coding-agent"]),
  );
  const captured = report.cases
    .flatMap((item) => item.evidence.runs)
    .map((run) => `${run.error ?? ""}\n${run.stdout}\n${run.stderr}`)
    .join("\n")
    // Captured RPC output is JSON-encoded, so collect a de-escaped copy: drop the
    // JSON newline/tab escapes first ("share:\n" is not a path), then collapse the
    // doubled backslashes so a real Windows path still reads as `C:\Users`.
    .replaceAll("\\n", " ")
    .replaceAll("\\t", " ")
    .replaceAll("\\\\", "\\");
  assert.doesNotMatch(captured, /[A-Za-z]:\\[A-Za-z0-9_]/);
  assert.doesNotMatch(captured, /Users\/[A-Za-z0-9_]/);
  assert.match(report.cases[0].evidence.note, /masked as <repo>/);
});

test("README security policy link is shipped in the npm package", async () => {
  const packDir = await mkdtemp(join(tmpdir(), "pi-spotify-widget-pack-"));
  const installDir = await mkdtemp(join(tmpdir(), "pi-spotify-widget-install-"));
  try {
    runNpm(["pack", "--pack-destination", packDir, "--silent"]);
    const tarballName = (await readdir(packDir)).find((name) => name.endsWith(".tgz"));
    assert.ok(tarballName, "npm pack should produce a tarball");
    const tarballPath = join(packDir, tarballName);

    runNpm(["install", tarballPath, "--prefix", installDir, "--no-save", "--silent"]);
    const installedRoot = join(installDir, "node_modules", packageJson.name);
    const packagedReadme = await readFile(join(installedRoot, "README.md"), "utf8");
    const securitySection = packagedReadme.split("## Security")[1]?.split("## ")[0] ?? "";
    assert.match(securitySection, /\[`SECURITY\.md`\]\(SECURITY\.md\)/);

    const packagedSecurity = await readFile(join(installedRoot, "SECURITY.md"), "utf8");
    assert.match(packagedSecurity, /^# Security Policy\b/m);
    assert.match(packagedSecurity, /^## Supported versions\b/m);
    assert.match(packagedSecurity, /^## Reporting a vulnerability\b/m);
    assert.match(packagedSecurity, /private security advisory/i);
    assert.match(packagedSecurity, /local user permissions/i);
  } finally {
    await rm(packDir, { recursive: true, force: true });
    await rm(installDir, { recursive: true, force: true });
  }
});
