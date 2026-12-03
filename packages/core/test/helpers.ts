import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { candidateUserDirs, type Env } from "../src/index.js";

export const SETTINGS_LF = `{
  // my theme
  "workbench.colorTheme": "Dark Modern",
  "editor.fontSize": 14,
  "pgsql.connections": [{ "server": "db.example", "password": "" }],
}
`;
export const SETTINGS_CRLF = SETTINGS_LF.replace(/\n/g, "\r\n");

export interface Sandbox {
  env: Env;
  home: string;
  userDir: string;
  settings: string;
  profileSettings: string;
  def: string;
  write(file: string, content: string): void;
  read(file: string): string;
  cleanup(): void;
}

export function makeSandbox(opts: { settings?: string; profile?: string | null } = {}): Sandbox {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ms-")));
  const vars: Record<string, string | undefined> = { PATH: process.env["PATH"] };
  if (process.platform === "win32") vars["APPDATA"] = path.join(home, "AppData", "Roaming");
  const env: Env = { home, platform: process.platform, vars };
  const userDir = (candidateUserDirs(env)[0] as { userDir: string }).userDir;
  const settings = path.join(userDir, "settings.json");
  const profileSettings = path.join(userDir, "profiles", "p1", "settings.json");
  fs.mkdirSync(path.dirname(profileSettings), { recursive: true });
  fs.writeFileSync(settings, opts.settings ?? SETTINGS_LF);
  if (opts.profile !== null) fs.writeFileSync(profileSettings, opts.profile ?? SETTINGS_LF);
  else fs.rmSync(path.dirname(profileSettings), { recursive: true });
  const def = path.join(home, ".claude");
  return {
    env,
    home,
    userDir,
    settings,
    profileSettings,
    def,
    write(file, content) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    },
    read: (file) => fs.readFileSync(file, "utf8"),
    cleanup() {
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
}

/** A default account with a session, memory, history and instructions. */
export function seedDefault(sb: Sandbox): void {
  sb.write(path.join(sb.def, "projects", "-proj", "s1.jsonl"), '{"a":1}\n');
  sb.write(path.join(sb.def, "projects", "-proj", "memory", "MEMORY.md"), "- note\n");
  sb.write(path.join(sb.def, "file-history", "h1"), "h");
  sb.write(path.join(sb.def, "CLAUDE.md"), "# rules\n");
  sb.write(path.join(sb.def, "settings.json"), '{"hooks":{}}');
  sb.write(path.join(sb.home, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "default@example.com", fullName: "Secret Name" }, other: "x" }));
}

export const isWin = process.platform === "win32";
