# Multi-Machine Usage

English | [简体中文](README.zh-CN.md)

An [Orca](https://www.onorca.dev) plugin that merges token usage from this computer and **every remote machine you turn on** into one sidebar panel, with today's total in the status bar.

<p align="center">
  <img src="images/panel.png" alt="Overview: today's tokens and cost by machine, what the cost would buy, and the token mix" width="380">
  <img src="images/activity.png" alt="Activity: a calendar of the year, busiest hours, projects and sessions" width="380">
</p>
<p align="center">
  <img src="images/share.png" alt="Share: a picture of today's usage with an editable name and post text" width="380">
  <img src="images/settings.png" alt="Sources and prices: language, machines, providers and the price table" width="380">
</p>

<sub>Screenshots use made-up data from `scripts/demo.mjs`.</sub>

## What you see

Three tabs:

- **Overview**: one sentence on how the period compares with what came before, tokens and cost side by side, the split by machine, and what the cost would buy (21 things, from a coffee to a small island). Below that: the token mix (cache read, cache write, new input, output) by count and by cost, the trend, and the models.
- **Activity**: a calendar of the whole year (half a year fits on screen; scroll for the rest), the hours you use it, projects, and sessions and bots. Click a day to see only that day. Sessions sort by usage or by last used; click again to reverse. A bot's sessions are combined in its row.
- **Limits**: how much of each provider's limit is left on each machine, when it resets, and roughly where you'll end up at the current pace. Providers without a limit are listed with the reason, never as zero. Earlier periods appear once the plugin has recorded them itself.

And around them:

- **Time and machine filters**: today (default), 7 days, 30 days, all time, or any single day. Click a machine or provider to exclude it. Overview and Activity both follow.
- **Kind words**: a short note when you rested, stayed up late or worked a lot, one a day at most. Turn it off in settings.
- **Share**: a picture of today, 7 days, 30 days or the year. It shows usage, the cost if you want it, and a name you can edit or clear. It never shows machines, projects or sessions. **Share on X** copies the picture and opens X with the text filled in; you paste the picture and post it yourself. You can also save the picture.
- **Costs** are estimates from API list prices, not a bill.
- **English and Chinese**: the panel follows Orca's language (Chinese in Chinese, English for everything else), or pick one in settings. The plugin name, sidebar tab and command name live in the plugin manifest, which holds one language, so they stay in English.
- **Status bar**: `Today 572M`; hover for the split by machine.
- **New versions**: when a newer release is out, one line under the tabs links to its notes. Updating is up to you, in Orca.

## How it works

```
Plugin worker on the Orca host
  ├─ This computer: read directly
  └─ Remote machines you turn on in settings (all off by default): opens a background terminal in one of
     that machine's workspaces through Orca's own connection, runs a collector script with the Node that
     ships with Orca's remote runtime, and reads the result back
```

Every machine is read the same way:

1. **Ask Orca first**: which providers and models it has used there, what the sessions are called, and where the account folders are.
2. **Then read each provider's own records** in those folders. Supported today: Claude Code, Codex, Pi, Antigravity, DeepSeek Harness and OpenCode (including models such as MiniMax used through it). Other tools that left sessions on the machine are named in the panel as not counted yet.
3. **Never show unreadable as zero**: a provider Orca has used but the plugin can't read yet is marked in settings.

Providers and models are not hard-coded; the lists follow whatever your Orca uses.

### History

Claude Code and others clean up old transcripts. After each read the plugin saves the daily numbers (by machine, hour, model and project) in its own storage, so they stay after the originals are gone. Reading the same day again never counts it twice, and a smaller reading never replaces a larger saved one. A year takes roughly 150 KB per machine at one real machine's pace, and about 1.2 MB in a deliberately extreme test. Orca gives each plugin 5 MB.

Files are cached by size and modification time, and append-only logs are read from where the last read stopped, so later refreshes are fast. The plugin reads when Orca opens and every 15 minutes, reads this computer again when a local agent finishes, and refreshes on demand from the panel.

### Prices

Your own price > official pricing pages (Anthropic / OpenAI / Google / DeepSeek) > [LiteLLM](https://github.com/BerriAI/litellm) / [models.dev](https://models.dev) > a built-in snapshot.

Prices are fetched once a day. **Refresh prices** in settings lists what changed and applies it only after you confirm. A model with no listed price borrows one from its family (for example `gemini-4-hydrogen-tiered-high` uses `gemini-4-hydrogen`) and is shown in yellow.

## Install

Requires Orca 1.4.300 or later.

Open it from the [Orca plugin directory](https://orca.dev/plugins/cherrylover/orca-usage-panel), or in Orca go to **Settings → Plugins**, add a plugin from a Git URL, and enter:

```
https://github.com/CherryLover/orca-usage-panel
```

Or from the command line:

```sh
orca plugin install https://github.com/CherryLover/orca-usage-panel --json
```

The plugin runs its own code, so Orca asks you to approve its access first: running Node code, its own storage, and agent status events.

After installing, only this computer is counted. To add paired remote machines, click the gear in the panel and tick them one by one under **Machines**. Untick one and the plugin stops connecting to it. If you upgrade from 0.1.0 or 0.1.1, you need to tick them again.

## Good to know

- **A remote machine needs a workspace.** Orca opens remote terminals only inside a workspace. If a paired machine has none, the panel shows "No data"; open any folder in Orca on that machine.
- **What is counted.** The plugin reads all of a provider's records on the machine, so usage from a CLI or IDE outside Orca is included. Settings shows how many Orca sessions each provider has; untick a provider to leave it out.
- **Antigravity.** Its conversation database is undocumented. The usage fields (input, cache read, output, thinking) were worked out from the data, and generations carry no timestamp, so their hour is estimated from the order of steps.
- **Remote collection.** The plugin API reaches only the local Orca, so remote machines are read through Orca's own `orca` command line (`--environment`).
- **Limits belong to accounts.** Machines signed in to the same account report the same limit, so don't add them up. Orca refreshes these numbers on its own schedule; the panel says so when a reading is more than 2 hours old.
- **Copying the picture** uses a command that comes with the system (see below). On Linux it needs `wl-copy` or `xclip`. If copying fails, the panel says so and you can save the picture instead.
- **Where data goes.** A remote machine's usage summary, including session titles, project folder names and limit percentages, travels over Orca's own connection to the Orca host and is kept in the plugin's storage. Nothing is sent to third parties. The plugin makes only two kinds of network request itself: the price lists above, once a day, and a check for a new version, every 6 hours, at `https://api.github.com/repos/CherryLover/orca-usage-panel/releases/latest`. That request carries no usage, machine or account information, and the plugin never downloads or installs an update. Opening X happens only when you click **Share on X**, and only the text you see goes into the link. The GitHub button and the new-version line open this repository in your browser. **Feedback** opens a new GitHub issue in your browser with only the plugin version, Orca version and system type filled in; nothing is posted until you submit it there.

## Files read and written

This applies to this computer, and to a remote machine only after you turn it on. Source files are read-only and never modified.

**Orca's private local data (read-only)**

`<orcaUserData>` is `~/Library/Application Support/orca` on macOS, `~/.config/orca` on Linux, `%APPDATA%\orca` on Windows, and `~/.orca` for the remote runtime.

| Path | Used for |
| --- | --- |
| `<orcaUserData>/agent-session-domain.db` | Providers used, session names, account folders |
| `<orcaUserData>/agent-model-catalog.db` | Model display names |
| `~/.orca/bots/*/bot.json` (or `<orcaUserData>/bots/*/bot.json` if absent) | Bot names |
| `<orcaUserData>/bot-work.sqlite`, `<orcaUserData>/orchestration.db` | Matching sessions to the bot that started them |
| `<orcaUserData>/agy-sessions/*/conversations/*.db` | Usage of Antigravity sessions in Orca |

The list of remote machines comes from `orca environment list --json`; `orca-environments.json` is not read directly.

**Agent transcripts (read-only)**

| Path | Provider |
| --- | --- |
| `~/.claude/projects/`, `$CLAUDE_CONFIG_DIR/projects/` | Claude Code |
| `~/.codex/sessions/`, `~/.codex/archived_sessions/`, and the same folders under `$CODEX_HOME`, including sessions Codex has compressed to `.jsonl.zst` | Codex |
| `~/.pi/` | Pi |
| `~/.gemini/antigravity/conversations/`, `~/.gemini/antigravity-cli/conversations/` | Antigravity |
| `~/.dsh/sessions/`, `$DSH_HOME/sessions/` | DeepSeek Harness |
| `opencode.db` and `opencode-*.db` in `~/.local/share/opencode/`, `$XDG_DATA_HOME/opencode/` and Orca's own OpenCode account folders (`managed-data-accounts/opencode/*/data/opencode/` in Orca's data folder); the file `$OPENCODE_DB` points to | OpenCode |

Other account folders recorded in Orca's sessions are read with the same layout. The plugin takes usage, model, time, project folder name, and the first user message (up to 80 characters, used as the title when Orca has no name for the session).

**Only checked for session files (never opened)**

To tell you when a tool is left out of the numbers, the plugin lists these folders and looks at whether session files exist and when they last changed. It doesn't read their contents.

| Path | Tool |
| --- | --- |
| `~/.hermes/state.db`, `~/.hermes/profiles/*/state.db` | Hermes |
| `~/.grok/sessions/`, `~/.grok/agent-host/projects/`, `~/.grok/agent-host-daemon/projects/` | Grok |
| `~/.kiro/sessions/` | Kiro |
| `~/.gemini/tmp/*/chats/` | Gemini |
| `~/.copilot/session-state/` | Copilot |
| `~/.cursor/projects/` | Cursor |
| `~/.qoder/projects/` | Qoder CLI |
| `~/.codebuddy/projects/` | CodeBuddy |
| `~/.omp/agent/sessions/` | OMP |
| `~/.prime/agent/sessions/` | Prime Agent |
| `~/.openclaw/agents/`, `~/.clawdbot/agents/` | OpenClaw |
| `~/.local/share/devin/cli/transcripts/`, `~/.local/share/devin/cli/agent_logs/` | Devin |
| `~/.factory/sessions/`, `~/.factory/projects/` | Droid |
| `~/.cline/data/sessions/` | Cline |
| `~/.kimi-code/sessions/` | Kimi |
| `~/.local/share/muse/sessions/` | Muse |
| `~/.zcode/cli/db/db.sqlite` | ZCode |
| `~/.jcode/sessions/` | Jcode |
| `~/.rovodev/sessions/` | Rovo Dev |

**Commands run**

| Command | Where | What is kept |
| --- | --- | --- |
| `orca environment list --json` | This computer | Names of paired machines |
| `orca status --json` | This computer | Orca's version, filled in when you click **Feedback** |
| `orca account list --json` | This computer and remote machines you turned on | For each provider: name, status, failure code, time of the reading, and for each limit window its name, percentage used, length and reset time. The output also contains account emails and IDs. They are dropped on that machine: never sent back, stored or logged. No refresh option is used and no credentials are read. |
| `zstd -dcq` | This computer and remote machines you turned on, only when their Node is older than 22.15 and can't unpack compressed sessions itself | Nothing; it unpacks to memory, and no unpacked copy is written |
| `osascript` (macOS), `powershell` (Windows), `wl-copy` or `xclip` (Linux) | This computer, only when you click **Share on X** | Nothing; it puts the picture on the clipboard, replacing what was there |

The computer's user name is read as the default name on share pictures. It stays on this computer unless you share a picture that shows it.

**Kept in plugin storage**

| Key | Contents |
| --- | --- |
| `history.<machine>.<YYYY-MM>` | Daily numbers by hour, provider, model and project |
| `machines` | The latest summary of each machine, including session titles and limits |
| `quota` | The last 12 periods of each limit: reset time, highest percentage seen, time of the reading |
| `remotes`, `excluded`, `unit`, `lang`, `locale`, `care`, `shareName` | Your choices |
| `prices.*` | Price lists and your own prices |
| `update` | When the plugin last checked for a new version, and the latest version it found |

**Files written outside plugin storage**

| Path | Where | Notes |
| --- | --- | --- |
| `~/.cache/orca-usage-panel/collect-v1.json` | This computer and remote machines you turned on | Cache for incremental reads (a `.tmp` appears briefly while writing) |
| `~/.cache/orca-usage-panel/collector-<hash>.cjs` | Remote machines you turned on | The collector script, identical to [`src/worker/collector.cjs`](src/worker/collector.cjs) |
| `~/.cache/orca-usage-panel/out-<nonce>.txt` | Remote machines you turned on | The result waiting to be read; deleted after the last page |
| `<system temp folder>/oup-*` | This computer and remote machines you turned on | Read-only snapshot copies of SQLite databases; deleted after use |
| `<system temp folder>/oup-share-*/usage.png` | This computer | The share picture on its way to the clipboard; deleted right after |

To clean up, delete `~/.cache/orca-usage-panel/`.

## Development

```sh
node scripts/build.mjs          # bundle the collector and inline the panel (Node 22.15 or later)
node --test test/*.test.mjs     # unit and end-to-end tests (real collection, real sh channel; Node 22.15 or later)
node scripts/demo.mjs           # write demo pages to .orca/demo/*.html
orca plugin dev watch . --check --json   # load this folder in Orca
```

`panel/index.html` and `src/worker/collector.cjs` are build output. They are committed so that installing from Git needs no build. See [CLAUDE.md](CLAUDE.md) (in Chinese) for the structure and design decisions.

## License

[MIT](LICENSE)
