import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main, parseArgs } from "../src/cli.js";
import { isWin, makeSandbox, seedDefault, type Sandbox } from "../../core/test/helpers.js";

(globalThis as { __VERSION__?: string }).__VERSION__ = "9.9.9";

let sb: Sandbox;
afterEach(() => sb?.cleanup());

async function run(argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const code = await main(argv, sb.env, { out: (s) => (out += s), err: (s) => (err += s) });
  return { code, out, err };
}

describe("parseArgs", () => {
  it("splits command, args, flags and passthrough", () => {
    expect(parseArgs(["run", "work", "--json", "--dir=/x", "--sessions", "shared", "--", "--resume", "--flag"])).toEqual({
      cmd: "run",
      args: ["work"],
      flags: { json: true, dir: "/x", sessions: "shared" },
      rest: ["--resume", "--flag"],
    });
  });
  it("rejects unknown options and missing values", () => {
    expect(() => parseArgs(["list", "--nope"])).toThrow(/Unknown option/);
    expect(() => parseArgs(["add", "x", "--dir"])).toThrow(/needs a value/);
  });
});

describe("cli", () => {
  it("help / version / unknown", async () => {
    sb = makeSandbox();
    expect((await run([])).out).toContain("Usage: multiseat");
    expect((await run(["--help"])).code).toBe(0);
    expect((await run(["help"])).out).toContain("not affiliated with Anthropic");
    expect((await run(["--version"])).out.trim()).toBe("9.9.9");
    const u = await run(["frobnicate"]);
    expect(u.code).toBe(2);
    expect(u.err).toContain("unknown command");
  });
  it("add -> list -> use -> status -> use default -> remove, end to end", async () => {
    sb = makeSandbox();
    seedDefault(sb);
    const a = await run(["add", "work"]);
    expect(a.code).toBe(0);
    expect(a.out).toContain("Added \"work\"");
    const l = await run(["list", "--no-email"]);
    expect(l.out).toMatch(/\* default/);
    expect(l.out).toMatch(/work .*\[sessions: shared\]/);
    const lj = JSON.parse((await run(["list", "--json"])).out) as { name: string; email: string | null }[];
    expect(lj.map((x) => x.name)).toEqual(["default", "work"]);
    expect(lj[0]!.email).toBe("default@example.com");
    const dry = await run(["use", "work", "--dry-run"]);
    expect(dry.out).toContain("would update");
    expect(dry.out).toContain("[dry run]");
    expect(sb.read(sb.settings)).not.toContain("CLAUDE_CONFIG_DIR");
    const u = await run(["use", "work"]);
    expect(u.code).toBe(0);
    expect(u.out).toContain("Reload Window");
    const uj = JSON.parse((await run(["use", "work", "--json"])).out) as { account: string; targets: { changed: boolean }[] };
    expect(uj.account).toBe("work");
    expect(uj.targets.every((t) => !t.changed)).toBe(true);
    const s = await run(["status"]);
    expect(s.out).toContain("Active account: work");
    expect(s.code).toBe(0);
    expect(JSON.parse((await run(["status", "--json"])).out).active).toBe("work");
    expect((await run(["remove", "work"])).err).toContain("currently active");
    expect((await run(["switch", "default"])).code).toBe(0);
    const r = await run(["rm", "work"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("/logout");
  });
  it("rename keeps the folder and the active account; validates names", async () => {
    sb = makeSandbox();
    seedDefault(sb);
    await run(["add", "work"]);
    await run(["use", "work"]);
    const r = await run(["mv", "work", "job"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain(".claude-work");
    expect((await run(["status"])).out).toContain("Active account: job");
    expect((await run(["rename", "job"])).err).toContain("Usage: multiseat rename");
    expect((await run(["rename", "job", "default"])).err).toContain("reserved");
    expect((await run(["rename", "nope", "x"])).err).toContain("Unknown account");
  });
  it("--editor filters targets and rejects unknown editors", async () => {
    sb = makeSandbox();
    await run(["add", "work"]);
    const ok = await run(["use", "work", "--editor", "code", "--dry-run"]);
    expect(ok.code).toBe(0);
    expect(ok.out).toContain("Code / global");
    const bad = await run(["use", "work", "--editor", "cursor"]);
    expect(bad.code).toBe(1);
    expect(bad.err).toContain('No settings found for editor "cursor"');
    expect((await run(["status", "--editor", "Code"])).code).toBe(0);
  });
  it("--editor prefers an exact name over a substring (code != Code - Insiders)", async () => {
    sb = makeSandbox();
    const ins = path.join(path.dirname(path.dirname(sb.userDir)), "Code - Insiders", "User");
    fs.mkdirSync(ins, { recursive: true });
    fs.writeFileSync(path.join(ins, "settings.json"), "{}");
    await run(["add", "work"]);
    const r = await run(["use", "work", "--editor", "code", "--dry-run"]);
    expect(r.out).toContain("Code / global");
    expect(r.out).not.toContain("Insiders");
    const sub = await run(["use", "work", "--editor", "insiders", "--dry-run"]);
    expect(sub.out).toContain("Code - Insiders / global");
  });
  it("status: editors on different accounts is not an error; broken profiles are", async () => {
    sb = makeSandbox({ profile: null });
    const cur = path.join(path.dirname(path.dirname(sb.userDir)), "Cursor", "User");
    fs.mkdirSync(cur, { recursive: true });
    fs.writeFileSync(path.join(cur, "settings.json"), "{}");
    await run(["add", "work"]);
    await run(["use", "work", "--editor", "code"]);
    const s = await run(["status"]);
    expect(s.code).toBe(0);
    expect(s.out).toContain("differs per editor");
    expect(s.out).toContain("Code=work");
    const j = JSON.parse((await run(["status", "--json"])).out) as { active: string | null; perEditor: Record<string, string> };
    expect(j.active).toBeNull();
    expect(j.perEditor).toMatchObject({ Code: "work", Cursor: "default" });
  });
  it("status exits non-zero when inconsistent", async () => {
    sb = makeSandbox();
    await run(["add", "work"]);
    await run(["use", "work"]);
    sb.write(sb.profileSettings, "{}");
    const s = await run(["status"]);
    expect(s.code).toBe(1);
    expect(s.out).toContain("inconsistent");
    expect((await run(["list"])).out).toContain("No single active account");
  });
  it("sessions command and option validation", async () => {
    sb = makeSandbox();
    seedDefault(sb);
    await run(["add", "work"]);
    const iso = await run(["sessions", "work", "isolated"]);
    expect(iso.out).toContain("projects: isolated");
    const sh = await run(["sessions", "work", "shared"]);
    expect(sh.code).toBe(0);
    expect((await run(["sessions", "work", "weird"])).code).toBe(1);
    expect((await run(["add", "x", "--sessions", "weird"])).code).toBe(1);
    expect((await run(["sessions", "work"])).err).toContain("Missing argument");
    expect((await run(["add", "y", "--dir", path.join(sb.home, "ydir"), "--no-share-config", "--sessions", "isolated"])).out).toContain("isolated");
  });
  it("sessions merge reports conflicts", async () => {
    sb = makeSandbox();
    seedDefault(sb);
    await run(["add", "solo", "--sessions", "isolated"]);
    sb.write(path.join(sb.home, ".claude-solo", "projects", "-proj", "s1.jsonl"), "X");
    expect((await run(["sessions", "solo", "shared"])).out).toContain("conflicting entries kept in");
  });
  it("env prints a safe statement; run/doctor/migrate-legacy work", async () => {
    sb = makeSandbox();
    seedDefault(sb);
    await run(["add", "work"]);
    expect((await run(["env", "work", "--shell", "posix"])).out.trim()).toBe(`export CLAUDE_CONFIG_DIR='${path.join(sb.home, ".claude-work")}'`);
    expect((await run(["env", "default", "--shell", "fish"])).out.trim()).toBe("set -e CLAUDE_CONFIG_DIR");
    expect((await run(["env", "work", "--shell", "nope"])).code).toBe(1);
    expect((await run(["env", "zzz"])).err).toContain("Unknown account");
    const d = await run(["doctor"]);
    expect(d.code).toBe(0);
    expect(d.out).toContain("ok");
    expect(JSON.parse((await run(["doctor", "--json"])).out).length).toBeGreaterThan(0);
    const m = await run(["migrate-legacy", "--dry-run"]);
    expect(m.out).toContain("[dry run]");
    sb.env.vars["PATH"] = path.join(sb.home, "nowhere");
    const r = await run(["run", "work", "--", "x"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("not found on PATH");
  });
  it.skipIf(isWin)("run launches claude for the chosen account and propagates the exit code", async () => {
    sb = makeSandbox();
    await run(["add", "work"]);
    const bin = path.join(sb.home, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "claude"), '#!/bin/sh\n[ "$CLAUDE_CONFIG_DIR" = "$EXPECT" ] && exit 7 || exit 1\n', { mode: 0o755 });
    sb.env.vars["PATH"] = bin;
    sb.env.vars["EXPECT"] = path.join(sb.home, ".claude-work");
    expect((await run(["run", "work"])).code).toBe(7);
  });
  it("reports doctor errors with exit 1, and unexpected errors with exit 2", async () => {
    sb = makeSandbox();
    fs.mkdirSync(path.join(sb.home, "ms"));
    fs.writeFileSync(path.join(sb.home, "ms", "accounts.json"), "{bad");
    sb.env.vars["CLAUDE_MULTISEAT_HOME"] = path.join(sb.home, "ms");
    expect((await run(["doctor"])).code).toBe(1);
    const l = await run(["list"]);
    expect(l.code).toBe(1);
    expect(l.err).toContain("hint:");
    sb.env.vars["MULTISEAT_DEBUG"] = "1";
    const bad = await run(["use", "default", "--dry-run"]);
    expect(bad.code).toBe(1);
  });
});
