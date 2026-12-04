# Changelog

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
