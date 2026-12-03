import fs from "node:fs";
import { backupDir as backupDirOf, pathFor, registryFile } from "./env.js";
import { MultiseatError } from "./errors.js";
import { atomicWrite, ensureDir } from "./fsx.js";
import type { AccountRecord, Env, Registry } from "./types.js";
import { validateName } from "./validate.js";

export function emptyRegistry(): Registry {
  return { version: 1, accounts: {} };
}

function corrupt(file: string, why: string): MultiseatError {
  return new MultiseatError(
    "REGISTRY_CORRUPT",
    `Account registry is invalid (${why}): ${file}`,
    "Fix or delete the file (it only contains account names and folders), then try again. Nothing was overwritten.",
  );
}

export function loadRegistry(env: Env): Registry {
  const file = registryFile(env);
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return emptyRegistry();
    throw err;
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw corrupt(file, "not valid JSON");
  }
  if (typeof data !== "object" || data === null) throw corrupt(file, "not an object");
  const d = data as { version?: unknown; accounts?: unknown };
  if (d.version !== 1) throw corrupt(file, `unsupported version ${String(d.version)}`);
  if (typeof d.accounts !== "object" || d.accounts === null || Array.isArray(d.accounts)) throw corrupt(file, "accounts missing");
  const p = pathFor(env);
  const reg = emptyRegistry();
  for (const [name, rec] of Object.entries(d.accounts as Record<string, unknown>)) {
    try {
      validateName(name);
    } catch {
      throw corrupt(file, `bad account name "${name}"`);
    }
    const r = rec as Partial<AccountRecord> | null;
    if (!r || typeof r.dir !== "string" || !p.isAbsolute(r.dir)) throw corrupt(file, `bad dir for "${name}"`);
    if (r.sessions !== "shared" && r.sessions !== "isolated") throw corrupt(file, `bad sessions for "${name}"`);
    reg.accounts[name] = { dir: r.dir, sessions: r.sessions, shareConfig: r.shareConfig !== false };
  }
  return reg;
}

export function saveRegistry(env: Env, reg: Registry): void {
  const file = registryFile(env);
  ensureDir(pathFor(env).dirname(file), 0o700);
  atomicWrite(file, JSON.stringify(reg, null, 2) + "\n", 0o600);
}

export function backupDirectory(env: Env): string {
  return backupDirOf(env);
}
