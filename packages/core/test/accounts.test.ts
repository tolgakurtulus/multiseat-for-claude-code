import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ENV_KEY, MultiseatError, addAccount, renameAccount, sessionStats, currentAccount, inspectTargets, listAccounts, loadRegistry, readConfigDir, registryFile, removeAccount, resolveAccountDir, setSessions, useAccount, saveRegistry, backupDirectory } from "../src/index.js";
import { SETTINGS_CRLF, SETTINGS_LF, isWin, makeSandbox, seedDefault, type Sandbox } from "./helpers.js";

let sb: Sandbox;
afterEach(() => sb?.cleanup());

const code = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (e) {
    return e instanceof MultiseatError ? e.code : `OTHER:${String(e)}`;
  }
  return undefined;
};

describe("add / list / remove", () => {
  it("creates the folder, links shared data, registers the account", () => {
    sb = makeSandbox();
    seedDefault(sb);
    const r = addAccount(sb.env, "work");
    expect(r.account.dir).toBe(path.join(sb.home, ".claude-work"));
    expect(fs.readFileSync(path.join(r.account.dir, "projects", "-proj", "s1.jsonl"), "utf8")).toContain('"a":1');
    expect(fs.readFileSync(path.join(r.account.dir, "projects", "-proj", "memory", "MEMORY.md"), "utf8")).toBe("- note\n");
    expect(fs.readFileSync(path.join(r.account.dir, "CLAUDE.md"), "utf8")).toBe("# rules\n");
    if (!isWin) expect(fs.statSync(r.account.dir).mode & 0o777).toBe(0o700);
    expect(loadRegistry(sb.env).accounts["work"]).toEqual({ dir: r.account.dir, sessions: "shared", shareConfig: true });
    if (!isWin) expect(fs.statSync(registryFile(sb.env)).mode & 0o777).toBe(0o600);
  });
  it("NEVER links credentials, policy or settings from the default account", () => {
    sb = makeSandbox();
    seedDefault(sb);
    sb.write(path.join(sb.def, ".credentials.json"), '{"token":"x"}');
    sb.write(path.join(sb.def, "policy-limits.json"), "{}");
    const r = addAccount(sb.env, "work");
    for (const n of [".credentials.json", "policy-limits.json", "settings.json", ".claude.json"]) {
      expect(fs.existsSync(path.join(r.account.dir, n)), n).toBe(false);
    }
  });
  it("isolated mode gives private empty session folders; --no-share-config skips instructions", () => {
    sb = makeSandbox();
    seedDefault(sb);
    const r = addAccount(sb.env, "solo", { sessions: "isolated", shareConfig: false });
    expect(fs.lstatSync(path.join(r.account.dir, "projects")).isSymbolicLink()).toBe(false);
    expect(fs.readdirSync(path.join(r.account.dir, "projects"))).toEqual([]);
    expect(fs.existsSync(path.join(r.account.dir, "CLAUDE.md"))).toBe(false);
  });
  it("accepts a custom --dir, rejects bad names/dirs/duplicates", () => {
    sb = makeSandbox();
    seedDefault(sb);
    const custom = path.join(sb.home, "elsewhere", "acct");
    expect(addAccount(sb.env, "c", { dir: custom }).account.dir).toBe(custom);
    expect(code(() => addAccount(sb.env, "c"))).toBe("ACCOUNT_EXISTS");
    expect(code(() => addAccount(sb.env, "../x"))).toBe("INVALID_NAME");
    expect(code(() => addAccount(sb.env, "default"))).toBe("RESERVED_NAME");
    expect(code(() => addAccount(sb.env, "d", { dir: sb.def }))).toBe("INVALID_DIR");
    expect(code(() => addAccount(sb.env, "e", { dir: "rel" }))).toBe("INVALID_DIR");
    expect(code(() => addAccount(sb.env, "f", { dir: path.join(custom, "inner") }))).toBe("INVALID_DIR");
  });
  it.skipIf(isWin)("rejects an account folder that is a symbolic link", () => {
    sb = makeSandbox();
    const real = path.join(sb.home, "real");
    fs.mkdirSync(real, { mode: 0o755 });
    const link = path.join(sb.home, ".claude-link");
    fs.symlinkSync(real, link);
    expect(code(() => addAccount(sb.env, "link"))).toBe("INVALID_DIR");
    expect(fs.statSync(real).mode & 0o777).toBe(0o755); // target untouched
  });
  it.skipIf(isWin || process.getuid?.() === 0)("restores the sessions folder if merging fails halfway", () => {
    sb = makeSandbox();
    seedDefault(sb);
    const { account } = addAccount(sb.env, "solo", { sessions: "isolated" });
    sb.write(path.join(account.dir, "projects", "-new", "x.jsonl"), "x");
    fs.chmodSync(path.join(sb.def, "projects"), 0o555); // shared target not writable -> merge fails
    try {
      expect(() => setSessions(sb.env, "solo", "shared")).toThrow();
    } finally {
      fs.chmodSync(path.join(sb.def, "projects"), 0o755);
    }
    expect(fs.lstatSync(path.join(account.dir, "projects")).isDirectory()).toBe(true);
    expect(fs.existsSync(path.join(account.dir, "projects", "-new", "x.jsonl"))).toBe(true);
  });
  it("lists accounts with email (only the email is read) and active marker", () => {
    sb = makeSandbox();
    seedDefault(sb);
    addAccount(sb.env, "work");
    sb.write(path.join(sb.home, ".claude-work", ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "w@example.com" } }));
    const list = listAccounts(sb.env);
    expect(list.map((a) => a.name)).toEqual(["default", "work"]);
    expect(list[0]).toMatchObject({ email: "default@example.com", active: true, isDefault: true });
    expect(list[1]).toMatchObject({ email: "w@example.com", active: false, sessions: "shared" });
    expect(JSON.stringify(list)).not.toContain("Secret Name");
    expect(listAccounts(sb.env, { email: false })[0]!.email).toBeNull();
  });
  it("remove unregisters but leaves the folder; refuses the active account", () => {
    sb = makeSandbox();
    seedDefault(sb);
    const r = addAccount(sb.env, "work");
    useAccount(sb.env, "work");
    expect(code(() => removeAccount(sb.env, "work"))).toBe("ACCOUNT_ACTIVE");
    useAccount(sb.env, "default");
    expect(removeAccount(sb.env, "work").dir).toBe(r.account.dir);
    expect(fs.existsSync(r.account.dir)).toBe(true);
    expect(code(() => removeAccount(sb.env, "work"))).toBe("UNKNOWN_ACCOUNT");
  });
  it("rename changes only the registry key: folder, order, settings and active state are kept", () => {
    sb = makeSandbox();
    seedDefault(sb);
    const a = addAccount(sb.env, "a");
    addAccount(sb.env, "b", { sessions: "isolated" });
    addAccount(sb.env, "c");
    useAccount(sb.env, "b");
    const before = sb.read(sb.settings);
    expect(renameAccount(sb.env, "b", "bee")).toEqual({ dir: path.join(sb.home, ".claude-b") });
    const reg = loadRegistry(sb.env);
    expect(Object.keys(reg.accounts)).toEqual(["a", "bee", "c"]);
    expect(reg.accounts["bee"]).toEqual({ dir: path.join(sb.home, ".claude-b"), sessions: "isolated", shareConfig: true });
    expect(sb.read(sb.settings)).toBe(before);
    expect(currentAccount(sb.env)).toBe("bee");
    expect(fs.existsSync(path.join(sb.home, ".claude-bee"))).toBe(false);
    expect(renameAccount(sb.env, "a", "a")).toEqual({ dir: a.account.dir });
    expect(code(() => renameAccount(sb.env, "a", "c"))).toBe("ACCOUNT_EXISTS");
    expect(code(() => renameAccount(sb.env, "a", "default"))).toBe("RESERVED_NAME");
    expect(code(() => renameAccount(sb.env, "a", "../x"))).toBe("INVALID_NAME");
    expect(code(() => renameAccount(sb.env, "zz", "y"))).toBe("UNKNOWN_ACCOUNT");
  });
  it("sessionStats counts conversations by file stats only", () => {
    sb = makeSandbox();
    seedDefault(sb);
    expect(sessionStats(sb.env, path.join(sb.home, "nowhere"))).toEqual({ sessions: 0, lastUsed: null });
    sb.write(path.join(sb.def, "projects", "-proj", "s2.jsonl"), "{}\n");
    sb.write(path.join(sb.def, "projects", "-other", "s3.jsonl"), "{}\n");
    sb.write(path.join(sb.def, "projects", "-other", "notes.txt"), "x");
    sb.write(path.join(sb.def, "projects", "stray.jsonl"), "{}\n");
    const t = new Date("2026-01-02T03:04:05Z");
    fs.utimesSync(path.join(sb.def, "projects", "-other", "s3.jsonl"), t, new Date(Date.now() + 60_000));
    const s = sessionStats(sb.env, sb.def);
    expect(s.sessions).toBe(3);
    expect(s.lastUsed).toBeGreaterThan(Date.now());
    const shared = addAccount(sb.env, "work");
    expect(sessionStats(sb.env, shared.account.dir).sessions).toBe(3); // through the link
  });
  it("resolveAccountDir", () => {
    sb = makeSandbox();
    addAccount(sb.env, "w");
    expect(resolveAccountDir(sb.env, "default")).toBe(sb.def);
    expect(resolveAccountDir(sb.env, "w")).toBe(path.join(sb.home, ".claude-w"));
    expect(code(() => resolveAccountDir(sb.env, "zz"))).toBe("UNKNOWN_ACCOUNT");
  });
  it("corrupt registry is reported and never overwritten", () => {
    sb = makeSandbox();
    const f = registryFile(sb.env);
    for (const bad of ["{not json", "[]", '{"version":2,"accounts":{}}', '{"version":1}', '{"version":1,"accounts":{"../x":{"dir":"/a","sessions":"shared"}}}', '{"version":1,"accounts":{"a":{"dir":"rel","sessions":"shared"}}}', '{"version":1,"accounts":{"a":{"dir":"/a","sessions":"weird"}}}', "null"]) {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, bad);
      expect(code(() => loadRegistry(sb.env)), bad).toBe("REGISTRY_CORRUPT");
      expect(fs.readFileSync(f, "utf8")).toBe(bad);
    }
  });
});

describe("use (switching)", () => {
  it("writes every settings file (global + profiles), preserving CRLF and comments", () => {
    sb = makeSandbox({ settings: SETTINGS_CRLF, profile: SETTINGS_LF });
    seedDefault(sb);
    const { account } = addAccount(sb.env, "work");
    const r = useAccount(sb.env, "work");
    expect(r.targets.map((t) => t.changed)).toEqual([true, true]);
    expect(readConfigDir(sb.read(sb.settings))).toBe(account.dir);
    expect(readConfigDir(sb.read(sb.profileSettings))).toBe(account.dir);
    expect(sb.read(sb.settings)).toContain("// my theme");
    expect(sb.read(sb.settings).replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(sb.read(sb.profileSettings)).not.toContain("\r");
    expect(currentAccount(sb.env)).toBe("work");
  });
  it("is idempotent and reports unchanged files", () => {
    sb = makeSandbox();
    addAccount(sb.env, "work");
    useAccount(sb.env, "work");
    const before = sb.read(sb.settings);
    const again = useAccount(sb.env, "work");
    expect(again.targets.every((t) => !t.changed)).toBe(true);
    expect(sb.read(sb.settings)).toBe(before);
  });
  it("switching back to default removes our entry and keeps the rest of the file", () => {
    sb = makeSandbox();
    addAccount(sb.env, "work");
    useAccount(sb.env, "work");
    useAccount(sb.env, "default");
    expect(readConfigDir(sb.read(sb.settings))).toBeNull();
    expect(sb.read(sb.settings)).not.toContain(ENV_KEY);
    expect(sb.read(sb.settings)).toContain('"editor.fontSize": 14');
    expect(currentAccount(sb.env)).toBe("default");
  });
  it("dry run writes nothing", () => {
    sb = makeSandbox();
    addAccount(sb.env, "work");
    const r = useAccount(sb.env, "work", { dryRun: true });
    expect(r.dryRun).toBe(true);
    expect(r.targets.every((t) => t.changed)).toBe(true);
    expect(sb.read(sb.settings)).toBe(SETTINGS_LF);
    expect(fs.existsSync(backupDirectory(sb.env))).toBe(false);
  });
  it("backs up before writing (0600) and the backup equals the previous content", () => {
    sb = makeSandbox();
    addAccount(sb.env, "work");
    const r = useAccount(sb.env, "work");
    const b = r.targets[0]!.backup!;
    expect(fs.readFileSync(b, "utf8")).toBe(SETTINGS_LF);
    if (!isWin) expect(fs.statSync(b).mode & 0o777).toBe(0o600);
  });
  it("a syntax error in ANY file aborts the whole switch with nothing written", () => {
    sb = makeSandbox({ profile: '{ "broken": ' });
    addAccount(sb.env, "work");
    expect(code(() => useAccount(sb.env, "work"))).toBe("SETTINGS_PARSE");
    expect(sb.read(sb.settings)).toBe(SETTINGS_LF);
    expect(sb.read(sb.profileSettings)).toBe('{ "broken": ');
  });
  it("keeps the user's other environment variables", () => {
    const withVars = `{\n  "${ENV_KEY}": [{ "name": "FOO", "value": "bar" }]\n}\n`;
    sb = makeSandbox({ settings: withVars });
    addAccount(sb.env, "work");
    useAccount(sb.env, "work");
    expect(sb.read(sb.settings)).toContain('"FOO"');
    useAccount(sb.env, "default");
    expect(sb.read(sb.settings)).toContain('"FOO"');
    expect(sb.read(sb.settings)).not.toContain("CLAUDE_CONFIG_DIR");
  });
  it.skipIf(isWin || process.getuid?.() === 0)("rolls back files already written when a later write fails", () => {
    sb = makeSandbox();
    addAccount(sb.env, "work");
    const profDir = path.dirname(sb.profileSettings);
    fs.chmodSync(profDir, 0o555); // temp file cannot be created next to the profile's settings.json
    try {
      expect(() => useAccount(sb.env, "work")).toThrow();
      expect(sb.read(sb.settings)).toBe(SETTINGS_LF); // first file restored
    } finally {
      fs.chmodSync(profDir, 0o755);
    }
  });
  it("errors for unknown account, missing folder and missing editors", () => {
    sb = makeSandbox();
    expect(code(() => useAccount(sb.env, "nope"))).toBe("UNKNOWN_ACCOUNT");
    const { account } = addAccount(sb.env, "work");
    fs.rmSync(account.dir, { recursive: true, force: true });
    expect(code(() => useAccount(sb.env, "work"))).toBe("INVALID_DIR");
    fs.rmSync(sb.userDir, { recursive: true });
    expect(code(() => useAccount(sb.env, "default"))).toBe("NO_EDITORS");
  });
  it("status flags inconsistent files, unknown dirs and unparsable files", () => {
    sb = makeSandbox();
    addAccount(sb.env, "work");
    useAccount(sb.env, "work");
    sb.write(sb.profileSettings, SETTINGS_LF); // profile back to default
    expect(currentAccount(sb.env)).toBeNull();
    sb.write(sb.settings, `{"${ENV_KEY}":[{"name":"CLAUDE_CONFIG_DIR","value":"/somewhere/else"}]}`);
    sb.write(sb.profileSettings, `{"${ENV_KEY}":[{"name":"CLAUDE_CONFIG_DIR","value":"/somewhere/else"}]}`);
    expect(inspectTargets(sb.env).map((s) => s.account)).toEqual(["unknown", "unknown"]);
    sb.write(sb.settings, "{bad");
    expect(inspectTargets(sb.env)[0]!.error).toMatch(/Cannot parse/);
    expect(currentAccount(sb.env)).toBeNull();
    expect(currentAccount(sb.env, [])).toBeNull();
  });
});

describe("sessions mode", () => {
  it("shared -> isolated unlinks without deleting shared data; --copy copies it", () => {
    sb = makeSandbox();
    seedDefault(sb);
    const { account } = addAccount(sb.env, "work");
    setSessions(sb.env, "work", "isolated");
    expect(fs.lstatSync(path.join(account.dir, "projects")).isSymbolicLink()).toBe(false);
    expect(fs.readdirSync(path.join(account.dir, "projects"))).toEqual([]);
    expect(fs.existsSync(path.join(sb.def, "projects", "-proj", "s1.jsonl"))).toBe(true); // shared data intact
    expect(loadRegistry(sb.env).accounts["work"]!.sessions).toBe("isolated");
    expect(listAccounts(sb.env)[1]!.sessions).toBe("isolated");
    setSessions(sb.env, "work", "shared");
    setSessions(sb.env, "work", "isolated", { copy: true });
    expect(fs.existsSync(path.join(account.dir, "projects", "-proj", "s1.jsonl"))).toBe(true);
    expect(fs.lstatSync(path.join(account.dir, "projects")).isSymbolicLink()).toBe(false);
  });
  it("isolated -> shared merges the account's own sessions into the shared folder, no clobber", () => {
    sb = makeSandbox();
    seedDefault(sb);
    const { account } = addAccount(sb.env, "solo", { sessions: "isolated" });
    sb.write(path.join(account.dir, "projects", "-proj", "own.jsonl"), "own");
    sb.write(path.join(account.dir, "projects", "-proj", "s1.jsonl"), "CONFLICT");
    sb.write(path.join(account.dir, "projects", "-newproj", "x.jsonl"), "x");
    const changes = setSessions(sb.env, "solo", "shared");
    expect(fs.readFileSync(path.join(sb.def, "projects", "-proj", "s1.jsonl"), "utf8")).toBe('{"a":1}\n'); // untouched
    expect(fs.readFileSync(path.join(sb.def, "projects", "-proj", "own.jsonl"), "utf8")).toBe("own");
    expect(fs.existsSync(path.join(sb.def, "projects", "-newproj", "x.jsonl"))).toBe(true);
    expect(fs.lstatSync(path.join(account.dir, "projects")).isSymbolicLink()).toBe(true);
    const conflict = changes.find((c) => c.item === "projects")!;
    expect(conflict.conflicts).toBe(1);
    expect(fs.readFileSync(path.join(conflict.leftover!, "-proj", "s1.jsonl"), "utf8")).toBe("CONFLICT"); // kept, not lost
  });
  it("re-sharing is idempotent and replaces a link that points elsewhere", () => {
    sb = makeSandbox();
    seedDefault(sb);
    const { account } = addAccount(sb.env, "work");
    expect(setSessions(sb.env, "work", "shared").map((c) => c.action)).toEqual(["already", "already"]);
    fs.rmSync(path.join(account.dir, "file-history"));
    const other = path.join(sb.home, "other");
    fs.mkdirSync(other);
    fs.symlinkSync(other, path.join(account.dir, "file-history"), isWin ? "junction" : undefined);
    setSessions(sb.env, "work", "shared");
    expect(fs.realpathSync(path.join(account.dir, "file-history"))).toBe(fs.realpathSync(path.join(sb.def, "file-history")));
    expect(fs.existsSync(other)).toBe(true);
  });
  it("errors for unknown account / missing folder; creates the shared target if absent", () => {
    sb = makeSandbox();
    expect(code(() => setSessions(sb.env, "nope", "shared"))).toBe("UNKNOWN_ACCOUNT");
    const { account } = addAccount(sb.env, "fresh"); // no default data yet
    expect(fs.existsSync(path.join(sb.def, "projects"))).toBe(true);
    expect(fs.existsSync(path.join(account.dir, "projects"))).toBe(true); // link not dangling
    fs.rmSync(account.dir, { recursive: true, force: true });
    expect(code(() => setSessions(sb.env, "fresh", "isolated"))).toBe("INVALID_DIR");
  });
  it("isolating an already-isolated account is a no-op", () => {
    sb = makeSandbox();
    addAccount(sb.env, "w", { sessions: "isolated" });
    expect(setSessions(sb.env, "w", "isolated").map((c) => c.action)).toEqual(["already-isolated", "already-isolated"]);
  });
});

describe("Linux layout (simulated: layout comes from env.platform, file operations are POSIX)", () => {
  it.skipIf(isWin)("add / use / status work with ~/.config/Code/User, and XDG_CONFIG_HOME is honoured", () => {
    for (const xdg of [undefined, "xdgcfg"]) {
      sb = makeSandbox();
      const base = xdg ? path.join(sb.home, xdg) : path.join(sb.home, ".config");
      const env = { home: sb.home, platform: "linux" as const, vars: { PATH: process.env["PATH"], ...(xdg ? { XDG_CONFIG_HOME: base } : {}) } };
      const user = path.join(base, "Code", "User");
      fs.mkdirSync(path.join(user, "profiles", "p9"), { recursive: true });
      fs.writeFileSync(path.join(user, "settings.json"), SETTINGS_LF);
      fs.writeFileSync(path.join(user, "profiles", "p9", "settings.json"), SETTINGS_CRLF);
      seedDefault(sb);
      addAccount(env, "work");
      expect(fs.existsSync(path.join(base, "claude-multiseat", "accounts.json"))).toBe(true);
      useAccount(env, "work");
      expect(currentAccount(env)).toBe("work");
      expect(readConfigDir(fs.readFileSync(path.join(user, "profiles", "p9", "settings.json"), "utf8"))).toBe(path.join(sb.home, ".claude-work"));
      expect(listAccounts(env).find((a) => a.active)?.name).toBe("work");
      useAccount(env, "default");
      expect(currentAccount(env)).toBe("default");
      sb.cleanup();
    }
    sb = makeSandbox();
  });
});

describe("registry helpers", () => {
  it("saveRegistry/loadRegistry roundtrip drops unknown fields", () => {
    sb = makeSandbox();
    saveRegistry(sb.env, { version: 1, accounts: { a: { dir: path.join(sb.home, ".claude-a"), sessions: "isolated", shareConfig: false } } });
    expect(loadRegistry(sb.env).accounts["a"]!.shareConfig).toBe(false);
  });
});
