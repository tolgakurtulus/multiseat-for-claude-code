import os from "node:os";
import path from "node:path";
import type { Env } from "./types.js";

export function realEnv(): Env {
  return { home: os.homedir(), platform: process.platform, vars: { ...process.env } };
}

/** The path flavour matching the env's platform (lets tests exercise Windows layout on any OS). */
export function pathFor(env: Env): path.PlatformPath {
  return env.platform === "win32" ? path.win32 : path.posix;
}

/** Where the default account keeps its data. */
export function defaultConfigDir(env: Env): string {
  return pathFor(env).join(env.home, ".claude");
}

/** The default account's `.claude.json` lives in HOME, not inside ~/.claude. */
export function defaultIdentityFile(env: Env): string {
  return pathFor(env).join(env.home, ".claude.json");
}

/** Directory for multiseat's own state (registry + backups). Override with CLAUDE_MULTISEAT_HOME. */
export function stateDir(env: Env): string {
  const p = pathFor(env);
  const override = env.vars["CLAUDE_MULTISEAT_HOME"];
  if (override) return p.resolve(override);
  if (env.platform === "win32") {
    const appData = env.vars["APPDATA"] ?? p.join(env.home, "AppData", "Roaming");
    return p.join(appData, "claude-multiseat");
  }
  const xdg = env.vars["XDG_CONFIG_HOME"];
  const base = xdg && p.isAbsolute(xdg) ? xdg : p.join(env.home, ".config");
  return p.join(base, "claude-multiseat");
}

export function registryFile(env: Env): string {
  return pathFor(env).join(stateDir(env), "accounts.json");
}

export function backupDir(env: Env): string {
  return pathFor(env).join(stateDir(env), "backups");
}

/** Normalise a path for equality checks (case-insensitive on Windows/macOS, no trailing separators). */
export function normKey(env: Env, p: string): string {
  const pp = pathFor(env);
  let r = pp.resolve(p);
  if (r.length > 1 && (r.endsWith(pp.sep) || r.endsWith("/"))) r = r.slice(0, -1);
  return env.platform === "win32" || env.platform === "darwin" ? r.toLowerCase() : r;
}
