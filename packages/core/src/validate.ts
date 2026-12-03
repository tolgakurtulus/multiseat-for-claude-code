import fs from "node:fs";
import { defaultConfigDir, normKey, pathFor } from "./env.js";
import { MultiseatError } from "./errors.js";
import { DEFAULT_ACCOUNT, type Env, type Registry } from "./types.js";

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;

/** Account names become part of default paths and commands, so keep them boring (no traversal, no spaces). */
export function validateName(name: string): void {
  if (name.toLowerCase() === DEFAULT_ACCOUNT) {
    throw new MultiseatError("RESERVED_NAME", `"${DEFAULT_ACCOUNT}" is reserved for ~/.claude`);
  }
  if (!NAME_RE.test(name)) {
    throw new MultiseatError(
      "INVALID_NAME",
      `Invalid account name "${name}"`,
      "Use 1-32 letters, digits, '-' or '_', starting with a letter or digit.",
    );
  }
}

function isInside(env: Env, child: string, parent: string): boolean {
  const c = normKey(env, child);
  const p = normKey(env, parent);
  const sep = pathFor(env).sep;
  return c === p || c.startsWith(p.endsWith(sep) ? p : p + sep);
}

/**
 * A config dir must be an absolute, dedicated directory: not the default dir, not HOME or a
 * filesystem root, not an ancestor/descendant of the default dir or of any other account.
 */
export function validateConfigDir(env: Env, dir: string, reg: Registry, selfName?: string): string {
  const p = pathFor(env);
  if (dir.includes("\0")) throw new MultiseatError("INVALID_DIR", "Directory contains a NUL byte");
  if (!p.isAbsolute(dir)) {
    throw new MultiseatError("INVALID_DIR", `Directory must be an absolute path: ${dir}`);
  }
  const abs = p.resolve(dir);
  if (abs === p.parse(abs).root) throw new MultiseatError("INVALID_DIR", "Refusing to use a filesystem root");
  if (normKey(env, abs) === normKey(env, env.home)) throw new MultiseatError("INVALID_DIR", "Refusing to use your home directory");
  // A symlinked account folder would make chmod/links act on its target; require a real directory.
  try {
    if (fs.lstatSync(abs).isSymbolicLink()) {
      throw new MultiseatError("INVALID_DIR", `Directory is a symbolic link: ${abs}`, "Use a real folder (create the link target as the account folder instead).");
    }
  } catch (err) {
    if (err instanceof MultiseatError) throw err; // not existing yet is fine
  }
  const def = defaultConfigDir(env);
  if (isInside(env, abs, def) || isInside(env, def, abs)) {
    throw new MultiseatError(
      "INVALID_DIR",
      `Directory overlaps the default account directory (${def})`,
      "Pick a separate folder, e.g. ~/.claude-work.",
    );
  }
  for (const [n, rec] of Object.entries(reg.accounts)) {
    if (n === selfName) continue;
    if (isInside(env, abs, rec.dir) || isInside(env, rec.dir, abs)) {
      throw new MultiseatError("INVALID_DIR", `Directory overlaps account "${n}" (${rec.dir})`);
    }
  }
  return abs;
}

export function defaultDirFor(env: Env, name: string): string {
  return pathFor(env).join(env.home, `.claude-${name}`);
}
