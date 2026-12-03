import fs from "node:fs";
import path from "node:path";
import { MultiseatError } from "./errors.js";
import { ensureDir, isSymlink, lstatSafe, realpathSafe, unlinkLink } from "./fsx.js";

/** Conversation transcripts, per-project memory, and file-history (rewind data). */
export const SESSION_ITEMS = ["projects", "file-history"] as const;
/** User-authored instructions/extensions that are safe to reuse across accounts. */
export const CONFIG_ITEMS = ["CLAUDE.md", "agents", "skills", "commands"] as const;

/**
 * Things that must NEVER be shared, copied, backed up or opened by this tool. Sharing credentials
 * or per-account policy between accounts would defeat the point of separate accounts.
 */
export const NEVER_SHARE: readonly string[] = [
  ".credentials.json",
  ".claude.json",
  "settings.json",
  "settings.local.json",
  "policy-limits.json",
  "policy-limits.json.signature.json",
  "policy-limits.json.stamp.json",
  "remote-settings.json",
  "remote-settings.json.signature.json",
  "remote-settings.json.synced-at",
  "session-env",
  "sessions",
  "shell-snapshots",
  "plugins",
  "backups",
  "secrets",
  "bin",
];

const ALLOWED = new Set<string>([...SESSION_ITEMS, ...CONFIG_ITEMS]);

export function assertShareable(item: string): void {
  if (NEVER_SHARE.includes(item) || !ALLOWED.has(item)) {
    throw new MultiseatError("UNSAFE_SHARE", `Refusing to share "${item}"`);
  }
}

export type LinkResult = "linked" | "copied" | "exists" | "already" | "missing-source";

/** Link `dst` -> `src`. Directories use junctions on Windows (no admin rights needed). */
export function linkItem(src: string, dst: string, kind: "dir" | "file", platform: NodeJS.Platform = process.platform): LinkResult {
  const name = path.basename(dst);
  assertShareable(name);
  if (!fs.existsSync(src)) return "missing-source";
  const st = lstatSafe(dst);
  if (st) {
    if (st.isSymbolicLink() && realpathSafe(dst) === realpathSafe(src)) return "already";
    return "exists";
  }
  if (platform === "win32") {
    if (kind === "dir") {
      fs.symlinkSync(src, dst, "junction");
      return "linked";
    }
    try {
      fs.symlinkSync(src, dst, "file");
      return "linked";
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EPERM") throw err;
      fs.copyFileSync(src, dst); // no symlink privilege: a copy is the safe fallback
      return "copied";
    }
  }
  fs.symlinkSync(src, dst);
  return "linked";
}

export function isLinkedTo(dst: string, src: string): boolean {
  if (!isSymlink(dst)) return false;
  const a = realpathSafe(dst);
  const b = realpathSafe(src);
  return a !== null && a === b;
}

export function isDanglingLink(p: string): boolean {
  return isSymlink(p) && realpathSafe(p) === null;
}

/**
 * Move everything from `from` into `to` without overwriting anything. Entries that already exist in
 * `to` stay where they are in `from` (nothing is ever lost or clobbered). Returns the number of
 * entries left behind as conflicts.
 */
export function mergeMove(from: string, to: string): number {
  ensureDir(to, 0o700);
  let conflicts = 0;
  for (const entry of fs.readdirSync(from)) {
    const a = path.join(from, entry);
    const b = path.join(to, entry);
    const sa = fs.lstatSync(a);
    const sb = lstatSafe(b);
    if (!sb) {
      moveEntry(a, b);
    } else if (sa.isDirectory() && !sa.isSymbolicLink() && sb.isDirectory() && !sb.isSymbolicLink()) {
      conflicts += mergeMove(a, b);
      if (fs.readdirSync(a).length === 0) fs.rmdirSync(a);
    } else {
      conflicts++;
    }
  }
  return conflicts;
}

function moveEntry(a: string, b: string): void {
  try {
    fs.renameSync(a, b);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EXDEV") throw err;
    fs.cpSync(a, b, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
    fs.rmSync(a, { recursive: true });
  }
}

export { unlinkLink };
