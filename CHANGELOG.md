# Changelog

## 0.1.5

- VS Code extension only (the CLI stays at 0.1.4): the picker shows the active account first under an **active now** heading and names it in its title, so the highlighted row is no longer mistaken for the active one.
- The picker flags two accounts signed in with the same e-mail (**same login as …**), and the default account's chat count names the shared accounts it includes.
- Releases are published from GitHub Actions with trusted publishing.

## 0.1.4

- The CLI moves to 0.1.4 together with the extension (it stayed at 0.1.1 for 0.1.2 and 0.1.3). The extension is now also on Open VSX, for Cursor and VSCodium.
- VS Code: rename and remove accounts from the picker (pencil and trash buttons) or with **Multiseat: Rename Account** / **Multiseat: Remove Account**. Removing leaves the folder and login on disk.
- VS Code: **Multiseat: Use an Account for This Folder** saves `multiseat.folderAccount` (any account, `default` included) in the folder's settings; opening the folder offers to switch. `multiseat.autoSwitchFolderAccount` (user settings only) switches without asking.
- VS Code: per-account status-bar icon and color (**Multiseat: Set Account Icon and Color**, saved in `multiseat.accountStyles`).
- VS Code: the picker shows the number of chats and when each account with its own history was last used (from file names and dates only).
- VS Code: the doctor offers **Fix…** for problems it can repair itself: loose permissions, session links that do not match the account's mode, and profiles that disagree on the account.
- Core and CLI: `multiseat rename <old> <new>` (only the name changes; the folder stays). Doctor checks now carry a machine-readable fix.
- The demo video shows the new features.

## 0.1.3

- VS Code extension only: the account picker now ends with an **Add new account…** row (and a `+` button in its title bar) that starts the add flow, and every named account has a button that flips its sessions between shared and separate.

## 0.1.2

- VS Code extension only (the CLI stays at 0.1.1): the Marketplace page now shows the demo GIF and the README matches reality, including `npm install -g multiseat-for-claude-code` for the CLI.

## 0.1.1

- README: step-by-step install and usage guide for VS Code with the exact prompts and messages, the same walkthrough from the terminal, and a copy-paste prompt that lets Claude Code install and set everything up for you (it asks before changing anything and never touches credentials).
- README now matches reality: the extension is on the Marketplace; the CLI is built from source until it is on npm.
- Status bar: the account item uses the swap-arrows icon, matching the extension logo.
- Documentation is English only.

## 0.1.0

- First public version: CLI (`multiseat`) and VS Code extension.
- Per-account choice of shared or isolated sessions, with safe conversions.
- Safe `settings.json` editing (comments, trailing commas, BOM, CRLF preserved); backups; all-or-nothing switching.
- `doctor`, `env`, `run`, `--dry-run`, `--json`, `--editor`.
- `migrate-legacy`: one-off import helper for an earlier prototype.
