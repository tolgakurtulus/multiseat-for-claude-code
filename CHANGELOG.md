# Changelog

## 0.1.3

- Status bar: the account item now uses the swap-arrows icon, matching the extension logo.

## 0.1.2

- A copy-paste prompt in the README that lets Claude Code install and set everything up for you (asks before changing anything, never touches credentials).
- Documentation is English only.

## 0.1.1

- Documentation: step-by-step install and usage guide for VS Code, with the exact prompts and messages, plus the same walkthrough from the terminal.
- README now matches reality: the extension is on the Marketplace; the CLI is built from source until it is on npm.

## 0.1.0

- First public version: CLI (`multiseat`) and VS Code extension.
- Per-account choice of shared or isolated sessions, with safe conversions.
- Safe `settings.json` editing (comments, trailing commas, BOM, CRLF preserved); backups; all-or-nothing switching.
- `doctor`, `env`, `run`, `--dry-run`, `--json`, `--editor`.
- `migrate-legacy`: one-off import helper for an earlier prototype.
