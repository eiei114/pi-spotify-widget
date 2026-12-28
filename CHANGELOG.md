# Changelog

## [0.1.28] - 2026-12-29

### Changed

- Update the pinned Pi SDK dev/test dependencies to 1.10.0 and verify compatibility.

## [0.1.27] - 2026-12-10

### Fixed

- Playback commands (`/spotify:prev`, `/spotify:next`, `/spotify:pause`, `/spotify:play`, `/spotify:play-uri`) now honour Spotify's `Retry-After` when the command itself is rate limited. A 429 reports the wait (`Spotify pause is rate limited. Retry in 30s.`) instead of a bare HTTP code, and the widget defers its next poll for that same window instead of polling on the normal cadence during the throttle. 401 refresh-and-retry, the 403 device hint, Spotify's own `error.message` on other rejections and success handling are unchanged.

## [0.1.26] - 2026-12-07

### Fixed

- `/spotify:logout` now reports when the stored credential file could not be deleted instead of always announcing "Spotify logout complete." The warning names the auth file path and the OS error (for example `EPERM` on a locked Windows file) and asks you to delete the file manually; the widget and `/spotify:status` keep showing that credentials are still on disk. Token values are never printed.

## [0.1.25] - 2026-12-05

### Fixed

- Playback commands (`/spotify:prev`, `/spotify:next`, `/spotify:pause`, `/spotify:play`, `/spotify:play-uri`) now report Spotify's own `error.message` when a command is rejected, instead of guessing "no active device" for every 403 or dropping the reason behind a bare HTTP code. The device hint stays unchanged when Spotify sends no usable message, and the surfaced text is single-line and truncated to 160 characters.

## [0.1.24] - 2026-12-04

### Fixed

- `/spotify:help` now describes `/spotify:share` as it actually behaves: the command opens the X compose page with prefilled text (track, install steps, hashtags) and adding a screenshot stays manual. The command has never posted through the X API, and this change adds no API mode.

## [0.1.23] - 2026-12-04

### Fixed

- Keep the Now Playing widget metadata readable at the truncation boundary: `track — artist` is now measured in display columns, so a wide CJK name no longer wraps the widget line, and truncation never splits a surrogate pair or a grapheme cluster, which previously left a replacement glyph inside names containing emoji.

## [0.1.22] - 2026-12-03

### Fixed

- Accept the localized `intl-<locale>` Spotify track links that Copy link produces in `/spotify:play-uri`, alongside canonical links, links with query parameters, and `spotify:track:` URIs.

## [0.1.21] - 2026-11-19

### Changed

- Update the pinned Pi SDK dev/test dependencies to 1.5.2 and verify compatibility.

## [0.1.20] - 2026-11-06

### Changed

- Verify compatibility with Pi SDK 1.5.0 and pin the SDK dev/test dependencies.

## [0.1.19] - 2026-10-19

### Changed

- Add a copyable PowerShell Client ID setup example to the packaged examples guide.

## [0.1.18] - 2026-10-16

### Changed

- Verify compatibility with Pi SDK 1.2.0 and pin the SDK dev/test dependencies.

## [0.1.17] - 2026-10-12

### Changed

- Verify compatibility with Pi SDK 1.1.0 and pin the SDK dev/test dependencies.

### Fixed

- Keep a stable untagged version eligible for manual release after follow-up commits.
- Resume only missing release stages when an existing version tag is retried.

## [0.1.16] - 2026-09-30

### Changed

- Update `@earendil-works/pi-*` dependencies to `0.99.1`.

## [0.1.15] - 2026-09-27

- chore: periodic patch bump after 7+ days without npm publish

## 0.1.14 - 2026-09-27

- chore: periodic patch bump after 7+ days without npm publish

## 0.1.13 - 2026-09-27

- chore: periodic patch bump after 7+ days without npm publish

## 0.1.12 - 2026-09-27

- chore: periodic patch bump after 7+ days without npm publish

## 0.1.11 - 2026-09-27

- chore: periodic patch bump after 7+ days without npm publish

## Unreleased

## [0.1.10] - 2026-08-22

### Changed

- Merge the 2026-08-22 managed OSS dependency and maintenance PR batch.

## [0.1.9] - 2026-08-04

### Changed

- Bump package version for the Discord release webhook verification.

## [0.1.8] - 2026-07-20

### Fixed

- Align README release command with `npm version patch --no-git-tag-version` so tagging stays with `auto-release.yml`.

### Changed

- Add `version:check` PR guard and align CI bootstrap with the Pi extension template.

## [0.1.7] - 2026-07-04

### Fixed

- Move the npm publish workflow to Node 24, print runtime versions for diagnosis, and publish with `--provenance --access public` so npm Trusted Publishing has a fully compatible environment.

## [0.1.6] - 2026-07-04

### Fixed

- Trigger a fresh release after npm Trusted Publishing was reconfigured so the hardened publish workflow can publish the package successfully.

## [0.1.5] - 2026-07-04

### Fixed

- Harden npm publish workflow: support release-trigger fallback, skip already-published versions, publish with explicit public access, and print a direct Trusted Publishing hint on npm 404 failures.
- Clarify release docs and contributor release steps around `npm version patch --no-git-tag-version` and Trusted Publishing troubleshooting.

## [0.1.4] - 2026-07-04

### Changed

- Add Buy Me a Coffee sponsor button to README and native GitHub funding link via `.github/FUNDING.yml`.

All notable changes to this project will be documented in this file.

This project follows semantic versioning.

## [0.1.3] - 2026-06-27

### Changed

- README aligned with the current Pi OSS template baseline: expanded install paths (project-local, version pin, `pi -e npm:`), accurate package contents (`skills/`), and explicit `npm run ci` / `npm pack --dry-run` guidance in Development and Release.

## [0.1.2] - 2026-06-06

### Fixed

- Auto-release workflow was added in 0.1.1 but version never changed in that commit, preventing npm publish. This release bumps the version so auto-release triggers and publishes to npm.

## [0.1.1] - 2026-06-05

### Changed

- Removed template-maintenance docs (`github-template.md`, `repository-settings.md`, `typescript.md`) from the published package.
- Updated README doc links to match remaining docs.

## [0.1.0] - 2026-06-03

### Added

- Now Playing widget in Pi prompt editor (track, artist, playing/paused, progress seek bar).
- OAuth 2.0 + PKCE login via `/spotify:login` with localhost callback on port 8888.
- Interactive Client ID setup (Dashboard opens in browser; optional `PI_SPOTIFY_CLIENT_ID` env override).
- Secret-safe `/spotify:status`, `/spotify:logout`, and `/spotify:refresh`.
- Playback controls (`/spotify:prev`, `/spotify:next`, `/spotify:pause`, `/spotify:play`) and `/spotify:play-uri`.
- `/spotify:share` for X compose (intent URL; optional API credentials via env).
- `spotify-playback` Agent Skill for playback and share workflows.
- Token refresh lifecycle and adaptive polling with stale snapshot fallback.
- CI workflow and npm Trusted Publishing setup.
