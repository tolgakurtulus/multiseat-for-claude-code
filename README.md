# Multiseat for Claude Code

**Switch between multiple Claude Code accounts without signing out — in VS Code and in the terminal.**

> **Unofficial.** This project is not affiliated with, endorsed by, or sponsored by Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic, PBC.

Each account keeps its own login in its own folder, so switching never signs you out. Your conversation history can be **shared** between accounts or kept **separate** — you choose per account.

- 🔐 **Security first.** Never reads, copies, backs up, or logs credentials. No network access, no telemetry, no runtime dependencies in the CLI. See [SECURITY.md](SECURITY.md) and the [threat model](docs/THREAT-MODEL.md).
- 🪟🍎🐧 **macOS, Linux and Windows.** VS Code, VS Code Insiders, VSCodium and Cursor.
- 🧩 **Two front ends, one core.** A command-line tool (`multiseat`) and a VS Code extension (status-bar switcher).
- 🧷 **Safe edits.** Your `settings.json` keeps its comments, trailing commas, BOM and line endings. Every change is backed up first (private `0600` files), and a syntax error anywhere aborts the whole switch with nothing changed.

## Install

**CLI** (Node.js 20+):

```sh
npm install -g multiseat-for-claude-code   # pending: available after the first release
multiseat --help
```

**VS Code extension:** install the `.vsix` from the releases page (*Extensions view → … → Install from VSIX*). Marketplace listing: coming soon.

> Not published yet: until the first release, build from source (see *Development*).

## Quick start

```sh
multiseat add work              # creates ~/.claude-work (sessions shared with your default account)
multiseat use work              # points VS Code at that account
# VS Code: Cmd/Ctrl+Shift+P -> "Developer: Reload Window", then run /login once in Claude Code
multiseat use default           # back to your original account — still signed in
```

In VS Code, click the account name in the status bar instead. The extension asks before reloading, because a reload interrupts a running Claude Code session.

## Sessions: shared or separate

| Mode | What it means | Good for |
|---|---|---|
| `shared` (default) | The account uses the same `projects/` (conversations **and per-project memory**) and `file-history/` as your default account. A conversation started in one account shows up in the other. | One person with several accounts |
| `isolated` | The account keeps its own private history. | Keeping work and personal history apart |

Change it any time:

```sh
multiseat sessions work isolated            # unlink; shared data is never deleted
multiseat sessions work isolated --copy     # ...and start with a copy of the shared history
multiseat sessions work shared              # merge the account's own history into the shared folder
```

Switching to `shared` merges **without overwriting anything**: if a file exists in both places, yours stays where it is and the conflicting copy is kept next to it. Close Claude Code windows that use the account first, and don't run the same conversation from two accounts at once.

`CLAUDE.md`, `agents/`, `skills/` and `commands/` are linked too (opt out with `--no-share-config`). Credentials, settings, policy files, plugins and shell snapshots are **never** shared.

## Commands

| Command | Description |
|---|---|
| `multiseat list` | Accounts, active marker, e-mail label, session mode |
| `multiseat status` | Active account and the state of every settings file |
| `multiseat add <name> [--dir PATH] [--sessions shared\|isolated] [--no-share-config]` | Register an account |
| `multiseat use <name\|default> [--dry-run] [--editor code\|cursor\|…]` | Switch |
| `multiseat sessions <name> <shared\|isolated> [--copy]` | Change session sharing |
| `multiseat env <name\|default> [--shell posix\|fish\|powershell\|cmd]` | Print a statement that selects the account in a terminal: `eval "$(multiseat env work)"` |
| `multiseat run <name\|default> [-- args]` | Start `claude` for that account in this terminal |
| `multiseat remove <name>` | Forget an account (its folder and login are left alone) |
| `multiseat doctor` | Read-only health check |

Add `--json` to `list`, `status`, `use` and `doctor` for scripting.

## How it works

Claude Code reads its login and data from `CLAUDE_CONFIG_DIR` (default `~/.claude`). Multiseat gives each account its own folder and sets that variable through the Claude Code extension's `claudeCode.environmentVariables` setting. Nothing else about Claude Code is modified. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Platform notes

- **VS Code profiles do not inherit each other's settings.** Multiseat therefore updates the default settings *and* every profile. The CLI does this for every editor it finds (limit it with `--editor`); the extension's status-bar switch does it for the editor it runs in, and *Switch Account in All Profiles and Editors* covers every editor. If two editors (say VS Code and Cursor) end up on different accounts, `multiseat doctor` just notes it; only profiles *within* one editor disagreeing counts as a problem.
- **Windows:** directory links use junctions (no admin rights or Developer Mode needed). Single-file links need symlink permission; otherwise `CLAUDE.md` is copied instead.
- **Remote / WSL / SSH windows** are not supported: the config folder lives on your local machine.
- **Portable VS Code:** set `CLAUDE_MULTISEAT_SETTINGS_DIRS` to its `User` folder (path-delimited list).

## Troubleshooting

Run `multiseat doctor`. It checks the registry, links, permissions and whether your settings files agree. Common cases: the editor shows the wrong account (reload the window), a workspace's `.vscode/settings.json` overrides the account (the status bar shows a warning icon).

## Responsible use

Use Multiseat only with accounts you are entitled to use. It is a convenience for people who legitimately have more than one account (for example work and personal). It is not a way to share one subscription between people or to get around usage limits; please follow [Anthropic's terms](https://www.anthropic.com/legal).

## Development

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm typecheck && pnpm build && pnpm coverage
pnpm package:vsix
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Licensed under the [Apache License 2.0](LICENSE).
