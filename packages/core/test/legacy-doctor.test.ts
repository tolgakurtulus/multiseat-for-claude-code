import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ENV_KEY, addAccount, applyFix, currentAccount, loadRegistry, migrateLegacy, readConfigDir, runDoctor, useAccount, saveRegistry, readEmail, hasLegacyBlock } from "../src/index.js";
import { isWin, makeSandbox, seedDefault, type Sandbox } from "./helpers.js";

let sb: Sandbox;
afterEach(() => sb?.cleanup());

function legacySettings(dir: string, eol = "\r\n"): string {
  return ["{", "  // claude-hesap:begin", `  "${ENV_KEY}": [{ "name": "CLAUDE_CONFIG_DIR", "value": ${JSON.stringify(dir)} }],`, "  // claude-hesap:end", '  "editor.fontSize": 14,', "}", ""].join(eol);
}

describe("migrateLegacy", () => {
  it("imports the old registry, detects shared sessions, converts the settings block, keeps the old registry", () => {
    sb = makeSandbox({ profile: null });
    seedDefault(sb);
    const legacy = path.join(sb.home, ".claude-legacy");
    fs.mkdirSync(legacy, { recursive: true });
    fs.symlinkSync(path.join(sb.def, "projects"), path.join(legacy, "projects"), isWin ? "junction" : undefined);
    fs.symlinkSync(path.join(sb.def, "file-history"), path.join(legacy, "file-history"), isWin ? "junction" : undefined);
    fs.symlinkSync(path.join(sb.def, "CLAUDE.md"), path.join(legacy, "CLAUDE.md"));
    const oldReg = path.join(sb.home, "hesaplar.json");
    fs.writeFileSync(oldReg, JSON.stringify({ legacy, "bad/name": "/x", rel: "relative", num: 5 }));
    sb.env.vars["CLAUDE_HESAP_REGISTRY"] = oldReg;
    sb.write(sb.settings, legacySettings(legacy));
    const before = sb.read(sb.settings);

    const dry = migrateLegacy(sb.env, { dryRun: true });
    expect(dry.imported).toEqual(["legacy"]);
    expect(sb.read(sb.settings)).toBe(before);
    expect(loadRegistry(sb.env).accounts["legacy"]).toBeUndefined();

    const r = migrateLegacy(sb.env);
    expect(r.registryFound).toBe(true);
    expect(r.imported).toEqual(["legacy"]);
    expect(r.skipped.map((s) => s.name).sort()).toEqual(["bad/name", "num", "rel"]);
    expect(loadRegistry(sb.env).accounts["legacy"]).toEqual({ dir: legacy, sessions: "shared", shareConfig: true });
    const after = sb.read(sb.settings);
    expect(hasLegacyBlock(after)).toBe(false);
    expect(readConfigDir(after)).toBe(legacy);
    expect(after).toContain('"editor.fontSize": 14');
    expect(currentAccount(sb.env)).toBe("legacy");
    expect(fs.existsSync(oldReg)).toBe(true);
    // idempotent: second run imports nothing and changes nothing
    const again = migrateLegacy(sb.env);
    expect(again.imported).toEqual([]);
    expect(again.skipped.find((s) => s.name === "legacy")?.reason).toMatch(/already/);
    expect(sb.read(sb.settings)).toBe(after);
  });
  it("keeps pointing at the same folder even if the old account could not be imported", () => {
    sb = makeSandbox();
    const odd = path.join(sb.home, "somewhere-else");
    sb.write(sb.settings, legacySettings(odd));
    const r = migrateLegacy(sb.env);
    expect(r.registryFound).toBe(false);
    expect(readConfigDir(sb.read(sb.settings))).toBe(odd);
    expect(hasLegacyBlock(sb.read(sb.settings))).toBe(false);
  });
  it("does nothing on a clean machine", () => {
    sb = makeSandbox();
    const r = migrateLegacy(sb.env);
    expect(r).toMatchObject({ registryFound: false, imported: [], skipped: [], settingsCleaned: [] });
  });
  it("imports an account whose folder does not exist yet as isolated", () => {
    sb = makeSandbox();
    const oldReg = path.join(sb.home, "hesaplar.json");
    fs.writeFileSync(oldReg, JSON.stringify({ later: path.join(sb.home, ".claude-later") }));
    sb.env.vars["CLAUDE_HESAP_REGISTRY"] = oldReg;
    migrateLegacy(sb.env);
    expect(loadRegistry(sb.env).accounts["later"]).toMatchObject({ sessions: "isolated", shareConfig: false });
  });
});

describe("doctor", () => {
  const levels = (sb: Sandbox) => runDoctor(sb.env).map((c) => `${c.level}:${c.id}`);

  it("clean setup", () => {
    sb = makeSandbox();
    seedDefault(sb);
    addAccount(sb.env, "work");
    useAccount(sb.env, "work");
    const c = runDoctor(sb.env);
    expect(c.some((x) => x.level === "error" || x.level === "warn")).toBe(false);
    expect(c.at(-1)).toMatchObject({ id: "summary", level: "ok" });
  });
  it("reports a corrupt registry and stops", () => {
    sb = makeSandbox();
    fs.mkdirSync(path.join(sb.home, ".config", "claude-multiseat"), { recursive: true });
    const env = { ...sb.env, vars: { ...sb.env.vars, CLAUDE_MULTISEAT_HOME: path.join(sb.home, "ms") } };
    fs.mkdirSync(path.join(sb.home, "ms"));
    fs.writeFileSync(path.join(sb.home, "ms", "accounts.json"), "{bad");
    expect(runDoctor(env).map((c) => c.id)).toEqual(["registry"]);
  });
  it("flags legacy blocks, unparsable settings and missing editors", () => {
    sb = makeSandbox();
    sb.write(sb.settings, legacySettings(path.join(sb.home, "x")));
    sb.write(sb.profileSettings, "{bad");
    const l = levels(sb);
    expect(l).toContain("warn:legacy");
    expect(l).toContain("error:settings-parse");
    fs.rmSync(sb.userDir, { recursive: true });
    expect(levels(sb)).toContain("warn:editors");
  });
  it("flags disagreeing settings and unknown directories", () => {
    sb = makeSandbox();
    addAccount(sb.env, "work");
    useAccount(sb.env, "work");
    sb.write(sb.profileSettings, "{}");
    expect(levels(sb)).toContain("warn:consistency:Code");
    expect(runDoctor(sb.env).find((c) => c.id === "consistency:Code")?.action).toEqual({ kind: "align", editor: "Code" });
    expect(() => applyFix(sb.env, { kind: "align", editor: "Code" })).toThrow(/choose an account/);
    sb.write(sb.settings, `{"${ENV_KEY}":[{"name":"CLAUDE_CONFIG_DIR","value":"/nowhere"}]}`);
    sb.write(sb.profileSettings, `{"${ENV_KEY}":[{"name":"CLAUDE_CONFIG_DIR","value":"/nowhere"}]}`);
    expect(runDoctor(sb.env).find((c) => c.id === "consistency")?.message).toMatch(/not a registered/);
  });
  it("flags missing folders, broken/mismatched links", () => {
    sb = makeSandbox();
    seedDefault(sb);
    const a = addAccount(sb.env, "a").account;
    const b = addAccount(sb.env, "b", { sessions: "isolated" }).account;
    const c = addAccount(sb.env, "c").account;
    fs.rmSync(a.dir, { recursive: true });
    // b is "isolated" in registry but we link it by hand; c is "shared" but we unlink one folder
    fs.rmSync(path.join(b.dir, "projects"), { recursive: true });
    fs.symlinkSync(path.join(sb.def, "projects"), path.join(b.dir, "projects"), isWin ? "junction" : undefined);
    fs.rmSync(path.join(c.dir, "file-history"));
    fs.mkdirSync(path.join(c.dir, "file-history"));
    fs.rmSync(path.join(c.dir, "projects"));
    fs.symlinkSync(path.join(sb.home, "gone"), path.join(c.dir, "projects"), isWin ? "junction" : undefined);
    const l = levels(sb);
    expect(l).toContain("error:dir:a");
    expect(l).toContain("warn:link:b:projects");
    expect(l).toContain("warn:link:c:file-history");
    expect(l).toContain("error:link:c:projects");
    const checks = runDoctor(sb.env);
    expect(checks.find((x) => x.id === "dir:a")?.action).toBeUndefined(); // a missing folder stays manual
    expect(checks.find((x) => x.id === "link:b:projects")?.action).toEqual({ kind: "sessions", account: "b", mode: "isolated" });
    expect(checks.find((x) => x.id === "link:c:projects")?.action).toEqual({ kind: "sessions", account: "c", mode: "shared" });
    expect(applyFix(sb.env, { kind: "sessions", account: "b", mode: "isolated" })).toBe("sessions b isolated");
    expect(applyFix(sb.env, { kind: "sessions", account: "c", mode: "shared" })).toBe("sessions c shared");
    expect(levels(sb).filter((x) => x.includes(":link:"))).toEqual([]);
  });
  it.skipIf(isWin)("flags loose permissions (folder, credentials file, state dir) without opening the credentials", () => {
    sb = makeSandbox();
    const a = addAccount(sb.env, "a").account;
    fs.chmodSync(a.dir, 0o755);
    fs.writeFileSync(path.join(a.dir, ".credentials.json"), "{}", { mode: 0o644 });
    fs.chmodSync(path.dirname(path.join(sb.home, ".config", "claude-multiseat", "x")), 0o755);
    const l = levels(sb);
    expect(l).toContain("warn:perm:a");
    expect(l).toContain("error:cred:a");
    expect(l).toContain("warn:state-perm");
    // every one of them comes with an automatic fix that clears it
    for (const c of runDoctor(sb.env)) if (c.action) applyFix(sb.env, c.action);
    expect(levels(sb).filter((x) => x.startsWith("warn") || x.startsWith("error"))).toEqual([]);
    expect(fs.statSync(path.join(a.dir, ".credentials.json")).mode & 0o777).toBe(0o600);
  });
  it("does not complain about an unused registry entry for a default-only machine", () => {
    sb = makeSandbox();
    saveRegistry(sb.env, { version: 1, accounts: {} });
    expect(runDoctor(sb.env).at(-1)?.level).toBe("ok");
  });
});

describe("readEmail", () => {
  it("reads only the e-mail; tolerates junk", () => {
    sb = makeSandbox();
    seedDefault(sb);
    expect(readEmail(sb.env, sb.def)).toBe("default@example.com");
    const d = path.join(sb.home, ".claude-x");
    fs.mkdirSync(d);
    expect(readEmail(sb.env, d)).toBeNull();
    fs.writeFileSync(path.join(d, ".claude.json"), "{not json");
    expect(readEmail(sb.env, d)).toBeNull();
    fs.writeFileSync(path.join(d, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: 5 } }));
    expect(readEmail(sb.env, d)).toBeNull();
    fs.writeFileSync(path.join(d, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "x".repeat(400) } }));
    expect(readEmail(sb.env, d)).toBeNull();
    fs.rmSync(path.join(d, ".claude.json"));
    fs.mkdirSync(path.join(d, ".claude.json")); // a directory, not a file
    expect(readEmail(sb.env, d)).toBeNull();
  });
});
