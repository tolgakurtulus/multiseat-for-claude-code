# Architecture

```
packages/
  core/     all logic, no `vscode` import; file system + platform injected via `Env`
  cli/      argument parsing + output  ->  bundled to one dependency-free dist/cli.js
  vscode/   status bar + commands; pure logic in logic.ts  ->  bundled to dist/extension.cjs
```

## What Multiseat reads and writes

| Path | Read | Written | Notes |
|---|---|---|---|
| `<editor>/User/settings.json` and `profiles/*/settings.json` | yes | **one key** | `claudeCode.environmentVariables` -> only the `CLAUDE_CONFIG_DIR` entry; edits computed by `jsonc-parser` |
| `<state>/accounts.json` | yes | yes (`0600`) | account name -> folder, session mode. `<state>` = `~/.config/claude-multiseat` or `%APPDATA%\claude-multiseat` |
| `<state>/backups/` | no | yes (`0700` dir, `0600` files) | copies of settings files taken before each change |
| `<account>/` (e.g. `~/.claude-work`) | links only | created (`0700`) | `projects`, `file-history`, `CLAUDE.md`, `agents`, `skills`, `commands` links |
| `~/.claude.json`, `<account>/.claude.json` | **only `oauthAccount.emailAddress`** | no | label for the account list |
| Keychain / `.credentials.json` | **never** | **never** | not opened, copied, backed up or logged |

## Switching

1. Detect editors (`Code`, `Code - Insiders`, `VSCodium`, `Cursor`; or `CLAUDE_MULTISEAT_SETTINGS_DIRS`).
2. Collect `settings.json` for the default profile and every named profile (profiles do not inherit each other).
3. Parse **all** files and compute the new text. Any syntax error aborts here, nothing written.
4. For each changed file: back it up, then write atomically. If a write fails, restore the files already written.
5. Tell the user to reload the window (the extension offers to).

The extension calls the same core `useAccount`, limited to the editor it runs in (found from `vscode.env.appName` and the extension's `globalStorageUri`, which also reveals the running profile; that profile's `settings.json` is created as `{}` if it does not exist yet). It never writes workspace settings (often committed to git), and "Switch Account in All Profiles and Editors" drops the editor limit. Consistency is judged per editor, so a Cursor install without Claude Code cannot make VS Code look broken.

## Sessions

`shared` links `<account>/projects` and `<account>/file-history` to the default account's folders.
`isolated` gives the account real, empty folders. Conversions:

- isolated -> shared: the account's folder is renamed to `<item>.premerge-<time>`, its contents are moved into the shared folder **without overwriting**, the link is created; leftovers (conflicts) stay in the parked folder.
- shared -> isolated: the link is removed (never its target) and an empty folder is created; `--copy` copies the shared data first.

Windows uses directory junctions (no elevation); files fall back to a copy if symlinks are not permitted.
