import fs from "node:fs";
import { defaultConfigDir, pathFor } from "./env.js";
import { ensureDir, isSymlink, lstatSafe, unlinkLink } from "./fsx.js";
import { CONFIG_ITEMS, SESSION_ITEMS, isLinkedTo, linkItem, mergeMove, type LinkResult } from "./links.js";
import type { Env, SessionMode } from "./types.js";

export interface SessionChange {
  item: string;
  action: string;
  /** Entries that could not be merged without overwriting; kept in `leftover`. */
  conflicts?: number;
  leftover?: string;
}

/**
 * Make an account's session data shared with the default account.
 * - Missing: link.
 * - Already a link to the default's folder: nothing to do.
 * - A real folder with data: its contents are merged into the default's folder WITHOUT overwriting
 *   (the old folder is first renamed to `<item>.premerge-<time>`; leftovers stay there, never deleted).
 */
export function shareSessions(env: Env, dir: string): SessionChange[] {
  const p = pathFor(env);
  const base = defaultConfigDir(env);
  const changes: SessionChange[] = [];
  for (const item of SESSION_ITEMS) {
    const src = p.join(base, item);
    const dst = p.join(dir, item);
    ensureDir(src, 0o700); // make sure the shared target exists so the link is never dangling
    const st = lstatSafe(dst);
    if (st && !st.isSymbolicLink() && st.isDirectory()) {
      const parked = `${dst}.premerge-${Date.now()}`;
      fs.renameSync(dst, parked);
      let conflicts: number;
      try {
        conflicts = mergeMove(parked, src);
        linkItem(src, dst, "dir", env.platform);
      } catch (err) {
        // Put the folder back so the account is never left without its sessions folder.
        if (!lstatSafe(dst)) fs.renameSync(parked, dst);
        throw err;
      }
      if (fs.readdirSync(parked).length === 0) {
        fs.rmdirSync(parked);
        changes.push({ item, action: "merged-and-linked" });
      } else {
        changes.push({ item, action: "merged-and-linked", conflicts, leftover: parked });
      }
      continue;
    }
    if (st && isSymlink(dst) && !isLinkedTo(dst, src)) {
      // linked somewhere else: replace our link, never touch its target
      unlinkLink(dst);
    }
    const r: LinkResult = linkItem(src, dst, "dir", env.platform);
    changes.push({ item, action: r });
  }
  return changes;
}

/**
 * Give an account its own private session data. Links are removed (the shared data is untouched).
 * With `copy`, the current shared data is copied into the account first.
 */
export function isolateSessions(env: Env, dir: string, copy = false): SessionChange[] {
  const p = pathFor(env);
  const base = defaultConfigDir(env);
  const changes: SessionChange[] = [];
  for (const item of SESSION_ITEMS) {
    const src = p.join(base, item);
    const dst = p.join(dir, item);
    if (isSymlink(dst)) {
      unlinkLink(dst);
      ensureDir(dst, 0o700);
      if (copy && fs.existsSync(src)) fs.cpSync(src, dst, { recursive: true, errorOnExist: false, force: false, preserveTimestamps: true });
      changes.push({ item, action: copy ? "isolated-with-copy" : "isolated" });
    } else {
      ensureDir(dst, 0o700);
      changes.push({ item, action: "already-isolated" });
    }
  }
  return changes;
}

export function shareConfig(env: Env, dir: string): SessionChange[] {
  const p = pathFor(env);
  const base = defaultConfigDir(env);
  const out: SessionChange[] = [];
  for (const item of CONFIG_ITEMS) {
    const src = p.join(base, item);
    const dst = p.join(dir, item);
    const kind = fs.existsSync(src) && fs.statSync(src).isDirectory() ? "dir" : "file";
    out.push({ item, action: linkItem(src, dst, kind, env.platform) });
  }
  return out;
}

/** Current state of an account's session folders. */
export function detectSessionMode(env: Env, dir: string): SessionMode {
  const p = pathFor(env);
  const base = defaultConfigDir(env);
  return SESSION_ITEMS.every((i) => isLinkedTo(p.join(dir, i), p.join(base, i))) ? "shared" : "isolated";
}

