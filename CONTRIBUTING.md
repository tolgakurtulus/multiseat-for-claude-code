# Contributing

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm typecheck && pnpm build && pnpm coverage
```

- `packages/core` — all logic. No `vscode` import; the file system and platform are injected through `Env`, so tests run against temporary sandboxes and never touch a real home directory.
- `packages/cli` — argument parsing and output only.
- `packages/vscode` — thin UI over the core (tested with an in-memory `vscode` stand-in).

Rules that keep the project safe:

1. **Never read, copy, link, back up or log credentials.** `NEVER_SHARE` in `links.ts` is a deny-list with a test for every entry; add to it, never remove from it.
2. Anything that writes goes through `atomicWrite` / `secureBackup`, and anything that edits `settings.json` goes through `jsonc-parser` (no regex edits).
3. Run tools with argument arrays, never shell strings.
4. New behaviour needs tests, including the failure path. Coverage thresholds are enforced in CI.
5. Pin new GitHub Actions to a commit SHA.

Windows- and Linux-only branches are exercised by the CI matrix; if you change them, please say how you tested.
