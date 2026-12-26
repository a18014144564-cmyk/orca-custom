# 观澜 · 经营参谋（`feat/fengshen-agent-edition` 分支跨仓定位）

> **先读总架构再动代码**：本分支是 **「观澜 · 经营参谋」**（代理商托管网页端 `/orca/` 与多用户隔离内核 `src/fengshen-multiuser/`），与同仓自用桌面版 `feat/four-zone-ui` **严格隔离、严禁互串**。
> - **完整新老系统分工说明书**：`https://github.com/a18014144564-cmyk/fengshen-orca-cloud/blob/main/docs/SYSTEM_MAP.md`
> - **新系统 · 云端底座**：`https://github.com/a18014144564-cmyk/fengshen-orca-cloud`（`main`）
> - **老系统 · 风神·经营通**（采集引擎、noVNC 远程登录风神、采集调度与既有看板，**100% 继续沿用、严禁在本仓库重写**）：`https://github.com/a18014144564-cmyk/fengshen`（`develop`）
> - 本分支只做 AI 参谋对话、模块部、AI 定时任务、钉钉 `dws` 无头设备流协同，以及对老系统采集进度的轻量只读通知与直达跳转；所有客户可见文案保持零技术黑话。

# Never steal focus

- Run tests and agent-launched apps with `ORCA_BACKGROUND_LAUNCH=1`. Never show, focus or activate windows on the user's desktop; use CDP screenshots of hidden renderers.

# Checks

CI runs everything on every push, and this machine is shared with other agents. Local checks only catch what you'd be embarrassed to push.

- Run `pnpm check:changed` once, right before pushing. Never `--no-verify`.
- While iterating, run only what you touched: `pnpm test <file> --maxWorkers=2`, `pnpm tc:node|tc:web|tc:cli`, `oxlint`/`oxfmt` on your files. Never run the full suite or tests for code you didn't change. That's CI's job ([details](.github/CONTRIBUTING.md#targeting-local-tests)).
- If a check fails, fix the cause before re-running. If it fails twice, stop and report.
- **Never run raw `tsc`** (`tsc`, `npx tsc`, `node_modules/.bin/tsc`, `pnpm exec tsc`). Use `pnpm tc:node|tc:web|tc:cli` (or `node config/scripts/typecheck/project-execution/run-typecheck-projects-in-parallel.mjs --project=...` when avoiding `pnpm`), which runs incremental `bun check`.

# Architecture

[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) maps the processes, what each owns, and where new code goes.

# Repo Rules

- **Tests are the exception.** Prove a change by running it (app via CDP screenshot, CLI, script), not by committing a test. Commit one only for logic where a silent regression is costly: parsers/codecs/round-trips, security boundaries (escaping, path traversal, auth, crypto), persistence/migrations/data loss, concurrency or state-machine invariants, cross-platform paths. It must call real code with minimal mocks, hardcode its expectations, and fail if the fix is reverted; prefer one invariant over many examples. Never test UI behavior ("button does X"), wiring/IPC glue, mock calls, copy, constants, or timing. Critical user flows belong in the golden E2E journeys (`tests/e2e/golden-journeys`), not unit tests. Delete low-value tests you touch instead of updating them. Perf contracts: `*.performance.test.*` only ([rules](./docs/agents-md-refs/test-antipatterns.md#perf-contracts)); more in [anti-patterns](./docs/agents-md-refs/test-antipatterns.md).

# Renderer store

Use `useAppStoreKey`, `useAppStoreEntry` or `useAppStoreFields` from `@/store/use-app-store-keys` for reactive reads and `appStoreActions` for commands. See [store guidance](src/renderer/src/store/AGENTS.md) when editing a store reader or writer, including in components.

# Design System

All UI work — layout, color, typography, spacing, component selection, UX behavior — must follow [`docs/STYLEGUIDE.md`](./docs/STYLEGUIDE.md). Use the tokens defined in `src/renderer/src/assets/main.css` (the canonical source) and the shadcn primitives in `src/renderer/src/components/ui/`. Don't invent new color values, font sizes, or shadow tiers when a documented one already covers the role.

# Electron UI Validation

- Always run tests and agent-launched apps in the background with `ORCA_BACKGROUND_LAUNCH=1`.
- Never steal monitor focus or reveal test windows: no `show()`, `showInactive()`, `bringToFront()`, `app.focus()`, or OS activation. Use CDP screenshots of hidden renderers.
- Keep native-focus and visible-window tests paused on the user's desktop; run them on an isolated display or CI.
- Rebuild modified launch-policy code before running an app (stale build wrappers are not safe).
- Use the `$electron` skill and Playwright CDP for rendered Orca UI checks. Do not use computer-use for Orca UI validation.
- Rendered UI E2E checks need an explicit, reproducible viewport and state.
- Screenshot presentational components without Electron: `pnpm fixtures:shot <id>` ([fixtures](docs/agents-md-refs/component-fixtures.md)).
- Screenshots/GIFs: dev build with seeded data, fixtures or mockups only; never real data.

# Code Style

## Avoid Comments

- Only use when code does not describe
- BE CONCISE. 1 LINE if possible (why not how)

# First Class Citizens

Every change must consider these areas:

1. Cross-Platform Support (mac/linux/windows)
   - Guard platform-specific behavior at runtime; use platform-aware shortcuts, paths, and existing process wrappers. Before changing platform-specific code, processes, shells, shortcuts, paths, or native modules, read [`docs/agents-md-refs/cross-platform-support.md`](./docs/agents-md-refs/cross-platform-support.md).
2. Remote hosts
   - Features should work locally and on remote hosts
3. Mobile
4. Folder Workspaces
   - Don't assume every workspace is a git worktree.

# Footguns

## Git / GitHub

If changing code around `git`, `gh`, source-control, or review behavior read [`docs/agents-md-refs/git-workflow.md`](./docs/agents-md-refs/git-workflow.md).

# Custom Release Delivery

- Always trigger unified 4-platform builds via `.github/workflows/build-custom-all.yml` (`gh workflow run build-custom-all.yml -R a18014144564-cmyk/orca-custom --ref feat/four-zone-ui`) so Windows, macOS, Android, and iOS share the exact same `bXX` build tag and versioned filenames (`orca-reset-<platform>-v<appVersion>-b<N>-<stamp>-<sha>.<ext>`).
- Whenever a custom release build finishes (Windows / macOS / Android / iOS), always include the 4 fixed Cloudflare R2 `/latest/` download URLs directly in the reply so the user never has to bookmark or look them up:
  - Windows: `https://orca-dl.paiban.pw/latest/orca-reset-windows-latest.exe`
  - macOS: `https://orca-dl.paiban.pw/latest/orca-reset-macos-latest.dmg`
  - Android: `https://orca-dl.paiban.pw/latest/orca-reset-android-latest.apk`
  - iOS: `https://orca-dl.paiban.pw/latest/orca-reset-ios-latest.ipa`
