import { spawn, type ChildProcess, type StdioOptions } from "node:child_process";
import fs from "node:fs";
import { pathFor } from "./env.js";
import { MultiseatError } from "./errors.js";
import type { Env } from "./types.js";

/** Find an executable on PATH without invoking a shell. On Windows prefers claude.exe over claude.cmd. */
export function resolveClaude(env: Env): string {
  const p = pathFor(env);
  const exts = env.platform === "win32" ? [".exe", ".cmd"] : [""];
  const dirs = (env.vars["PATH"] ?? env.vars["Path"] ?? "").split(p.delimiter).filter(Boolean);
  for (const d of dirs) {
    for (const e of exts) {
      const f = p.join(d, `claude${e}`);
      try {
        if (fs.statSync(f).isFile()) return f;
      } catch {
        /* keep looking */
      }
    }
  }
  throw new MultiseatError("CLAUDE_NOT_FOUND", "`claude` was not found on PATH", "Install Claude Code first: https://docs.claude.com/claude-code");
}

const CMD_UNSAFE = /["%^&|<>\r\n\0]/;

/**
 * Launch `claude` with CLAUDE_CONFIG_DIR set for one account. No shell string is ever built:
 * arguments are passed as an array. (Windows .cmd shims need cmd.exe, so arguments containing
 * cmd metacharacters are rejected instead of escaped.)
 */
export function spawnClaude(env: Env, configDir: string, args: string[], stdio: StdioOptions = "inherit"): ChildProcess {
  const exe = resolveClaude(env);
  const childEnv = { ...env.vars, CLAUDE_CONFIG_DIR: configDir } as NodeJS.ProcessEnv;
  if (env.platform === "win32" && exe.toLowerCase().endsWith(".cmd")) {
    for (const a of [exe, ...args]) {
      if (CMD_UNSAFE.test(a)) throw new MultiseatError("UNSAFE_ARGUMENT", `Argument not allowed with claude.cmd: ${a}`, "Install the native claude.exe, or avoid special characters.");
    }
    return spawn(env.vars["ComSpec"] ?? "cmd.exe", ["/d", "/s", "/c", exe, ...args], { env: childEnv, stdio, windowsHide: false });
  }
  return spawn(exe, args, { env: childEnv, stdio });
}
