import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MultiseatError, editorFromAppName, locateProfile, profileSettingsFile, runningEditorTargets, summarizeActive, candidateUserDirs, defaultConfigDir, defaultIdentityFile, detectEditors, normKey, pathFor, registryFile, settingsTargets, stateDir, validateConfigDir, validateName, emptyRegistry, realEnv, allSettingsTargets, backupDirectory } from "../src/index.js";
import { makeSandbox, type Sandbox } from "./helpers.js";

const mac = { home: "/Users/a", platform: "darwin" as const, vars: {} };
const lin = { home: "/home/a", platform: "linux" as const, vars: {} };
const win = { home: "C:\\Users\\a", platform: "win32" as const, vars: { APPDATA: "C:\\Users\\a\\AppData\\Roaming" } };

describe("platform layout", () => {
  it("state dir per OS", () => {
    expect(stateDir(mac)).toBe("/Users/a/.config/claude-multiseat");
    expect(stateDir({ ...lin, vars: { XDG_CONFIG_HOME: "/x/cfg" } })).toBe("/x/cfg/claude-multiseat");
    expect(stateDir({ ...lin, vars: { XDG_CONFIG_HOME: "relative" } })).toBe("/home/a/.config/claude-multiseat");
    expect(stateDir(win)).toBe("C:\\Users\\a\\AppData\\Roaming\\claude-multiseat");
    expect(stateDir({ ...win, vars: {} })).toBe("C:\\Users\\a\\AppData\\Roaming\\claude-multiseat");
    expect(stateDir({ ...lin, vars: { CLAUDE_MULTISEAT_HOME: "/tmp/ms" } })).toBe("/tmp/ms");
    expect(registryFile(lin)).toBe("/home/a/.config/claude-multiseat/accounts.json");
    expect(backupDirectory(lin)).toBe("/home/a/.config/claude-multiseat/backups");
  });
  it("editor dirs per OS", () => {
    expect(candidateUserDirs(mac)[0]!.userDir).toBe("/Users/a/Library/Application Support/Code/User");
    expect(candidateUserDirs(lin)[1]!.userDir).toBe("/home/a/.config/Code - Insiders/User");
    expect(candidateUserDirs({ ...lin, vars: { XDG_CONFIG_HOME: "/x" } })[0]!.userDir).toBe("/x/Code/User");
    expect(candidateUserDirs(win)[3]!.userDir).toBe("C:\\Users\\a\\AppData\\Roaming\\Cursor\\User");
    expect(candidateUserDirs({ ...win, vars: {} })[0]!.userDir).toBe("C:\\Users\\a\\AppData\\Roaming\\Code\\User");
  });
  it("default dirs", () => {
    expect(defaultConfigDir(mac)).toBe("/Users/a/.claude");
    expect(defaultIdentityFile(win)).toBe("C:\\Users\\a\\.claude.json");
    expect(pathFor(win).sep).toBe("\\");
  });
  it("normKey is case-insensitive on win/mac only and ignores trailing separators", () => {
    expect(normKey(win, "C:\\Users\\A\\.Claude\\")).toBe(normKey(win, "c:\\users\\a\\.claude"));
    expect(normKey(mac, "/Users/A/x")).toBe(normKey(mac, "/users/a/x/"));
    expect(normKey(lin, "/home/A/x")).not.toBe(normKey(lin, "/home/a/x"));
    expect(normKey(lin, "/")).toBe("/");
  });
  it("realEnv reflects the process", () => {
    expect(realEnv().platform).toBe(process.platform);
  });
});

describe("validateName", () => {
  it.each(["work", "a", "Legacy_1", "x-y"])("accepts %s", (n) => expect(() => validateName(n)).not.toThrow());
  it.each(["", "../x", "a/b", "a b", "-a", "a".repeat(33), "ç", "a\0b", "default", "DEFAULT"])("rejects %j", (n) => expect(() => validateName(n)).toThrowError(MultiseatError));
});

describe("validateConfigDir", () => {
  const env = lin;
  const reg = { version: 1 as const, accounts: { work: { dir: "/home/a/.claude-work", sessions: "shared" as const, shareConfig: true } } };
  it("accepts a dedicated absolute dir", () => {
    expect(validateConfigDir(env, "/home/a/.claude-new", reg)).toBe("/home/a/.claude-new");
  });
  it.each([
    ["relative/dir"],
    ["/"],
    ["/home/a"],
    ["/home/a/.claude"],
    ["/home/a/.claude/sub"],
    ["/home/a/.claude-work"],
    ["/home/a/.claude-work/nested"],
    ["/home"],
    ["/home/a/x\0y"],
  ])("rejects %j", (d) => expect(() => validateConfigDir(env, d, reg)).toThrowError(MultiseatError));
  it("allows an account to be re-validated against itself", () => {
    expect(() => validateConfigDir(env, "/home/a/.claude-work", reg, "work")).not.toThrow();
  });
  it("handles Windows paths", () => {
    expect(() => validateConfigDir(win, "C:\\Users\\a\\.claude-x", emptyRegistry())).not.toThrow();
    expect(() => validateConfigDir(win, "C:\\USERS\\A\\.CLAUDE", emptyRegistry())).toThrowError(/overlaps/);
    expect(() => validateConfigDir(win, "C:\\", emptyRegistry())).toThrowError(/root/);
    expect(() => validateConfigDir(win, "rel", emptyRegistry())).toThrowError(/absolute/);
  });
});

describe("editor detection", () => {
  let sb: Sandbox;
  afterEach(() => sb.cleanup());

  it("finds default + profile settings, skips dirs without settings.json", () => {
    sb = makeSandbox();
    fs.mkdirSync(path.join(sb.userDir, "profiles", "builtin", "agents"), { recursive: true });
    const t = allSettingsTargets(sb.env);
    expect(t.map((x) => x.scope)).toEqual(["global", "p1"]);
    expect(detectEditors(sb.env)).toHaveLength(1);
  });
  it("works without profiles", () => {
    sb = makeSandbox({ profile: null });
    expect(settingsTargets(sb.env, detectEditors(sb.env)[0]!).map((x) => x.scope)).toEqual(["global"]);
  });
  it("honours CLAUDE_MULTISEAT_SETTINGS_DIRS", () => {
    sb = makeSandbox();
    const custom = path.join(sb.home, "portable", "User");
    fs.mkdirSync(custom, { recursive: true });
    fs.writeFileSync(path.join(custom, "settings.json"), "{}");
    const env = { ...sb.env, vars: { ...sb.env.vars, CLAUDE_MULTISEAT_SETTINGS_DIRS: [custom, path.join(sb.home, "missing")].join(path.delimiter) } };
    expect(allSettingsTargets(env).map((x) => x.file)).toEqual([path.join(custom, "settings.json")]);
  });
  it("returns nothing when no editor exists", () => {
    sb = makeSandbox();
    fs.rmSync(sb.userDir, { recursive: true });
    expect(detectEditors(sb.env)).toEqual([]);
  });
});

describe("running-editor helpers", () => {
  it("locateProfile: default, named, windows, portable, unknown", () => {
    expect(locateProfile("/h/Library/Application Support/Code/User/globalStorage/ext.id")).toEqual({ userDir: "/h/Library/Application Support/Code/User", profileId: null });
    expect(locateProfile("/h/.config/Code/User/profiles/12b3b091/globalStorage/ext.id")).toEqual({ userDir: "/h/.config/Code/User", profileId: "12b3b091" });
    expect(locateProfile("C:\\Users\\a\\AppData\\Roaming\\Code\\User\\profiles\\abc\\globalStorage\\ext.id")).toEqual({ userDir: "C:\\Users\\a\\AppData\\Roaming\\Code\\User", profileId: "abc" });
    expect(locateProfile("/portable/data/user-data/User/globalStorage/x")?.userDir).toBe("/portable/data/user-data/User");
    expect(locateProfile("/somewhere/else")).toBeNull();
    expect(locateProfile("globalStorage/x")).toBeNull();
    expect(locateProfile("/globalStorage/x")).toEqual({ userDir: "/", profileId: null });
  });
  it("profileSettingsFile", () => {
    expect(profileSettingsFile(lin, { userDir: "/u/User", profileId: null })).toBe("/u/User/settings.json");
    expect(profileSettingsFile(lin, { userDir: "/u/User", profileId: "p" })).toBe("/u/User/profiles/p/settings.json");
  });
  it("editorFromAppName", () => {
    expect(editorFromAppName("Visual Studio Code")).toBe("Code");
    expect(editorFromAppName("Visual Studio Code - Insiders")).toBe("Code - Insiders");
    expect(editorFromAppName("Cursor")).toBe("Cursor");
    expect(editorFromAppName("VSCodium")).toBe("VSCodium");
    expect(editorFromAppName("Weird")).toBeNull();
  });
  it("runningEditorTargets creates a missing profile settings file as {} (0600) and returns every profile", () => {
    const sb = makeSandbox({ profile: null });
    try {
      const t = runningEditorTargets(sb.env, { userDir: sb.userDir, profileId: "new" }, "Code");
      expect(t.map((x) => x.scope).sort()).toEqual(["global", "new"]);
      const f = path.join(sb.userDir, "profiles", "new", "settings.json");
      expect(fs.readFileSync(f, "utf8")).toBe("{}\n");
      if (process.platform !== "win32") expect(fs.statSync(f).mode & 0o777).toBe(0o600);
      // second call must not clobber an existing file
      fs.writeFileSync(f, '{"a":1}');
      runningEditorTargets(sb.env, { userDir: sb.userDir, profileId: "new" }, "Code");
      expect(fs.readFileSync(f, "utf8")).toBe('{"a":1}');
    } finally {
      sb.cleanup();
    }
  });
  it("summarizeActive judges consistency per editor", () => {
    const st = (editor: string, scope: string, account: string | null, error?: string) => ({ target: { editor, scope, file: "f" }, dir: null, account, ...(error ? { error } : {}) });
    expect(summarizeActive([st("Code", "global", "w"), st("Code", "p", "w")])).toEqual({ overall: "w", perEditor: { Code: "w" }, broken: false });
    expect(summarizeActive([st("Code", "global", "w"), st("Cursor", "global", "default")])).toMatchObject({ overall: null, broken: false, perEditor: { Code: "w", Cursor: "default" } });
    expect(summarizeActive([st("Code", "global", "w"), st("Code", "p", "default")])).toMatchObject({ overall: null, broken: true });
    expect(summarizeActive([st("Code", "global", null, "bad")])).toMatchObject({ broken: true });
    expect(summarizeActive([])).toEqual({ overall: null, perEditor: {}, broken: false });
  });
});
