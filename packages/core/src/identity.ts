import fs from "node:fs";
import { defaultConfigDir, defaultIdentityFile, pathFor } from "./env.js";
import type { Env } from "./types.js";

/**
 * The only thing ever read from Claude's state files: `oauthAccount.emailAddress`, to label accounts.
 * No other field is kept, returned or logged. Credentials (Keychain / .credentials.json) are never opened.
 */
export function readEmail(env: Env, configDir: string): string | null {
  const p = pathFor(env);
  const file = p.resolve(configDir) === p.resolve(defaultConfigDir(env)) ? defaultIdentityFile(env) : p.join(configDir, ".claude.json");
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > 20 * 1024 * 1024) return null;
    const data = JSON.parse(fs.readFileSync(file, "utf8")) as { oauthAccount?: { emailAddress?: unknown } };
    const email = data.oauthAccount?.emailAddress;
    return typeof email === "string" && email.length < 320 ? email : null;
  } catch {
    return null;
  }
}
