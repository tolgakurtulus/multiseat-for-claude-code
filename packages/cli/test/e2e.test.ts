import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { isWin, makeSandbox, seedDefault, type Sandbox } from "../../core/test/helpers.js";

const bin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist/cli.js");
let sb: Sandbox;
afterEach(() => sb?.cleanup());

describe.skipIf(!fs.existsSync(bin))("built binary (dist/cli.js)", () => {
  function sh(args: string[]): { status: number | null; out: string; err: string } {
    const env: Record<string, string> = { PATH: process.env["PATH"] ?? "", HOME: sb.home, USERPROFILE: sb.home };
    if (isWin) env["APPDATA"] = sb.env.vars["APPDATA"] ?? "";
    const r = spawnSync(process.execPath, [bin, ...args], { env, encoding: "utf8" });
    return { status: r.status, out: r.stdout, err: r.stderr };
  }
  it("switches accounts in a sandboxed HOME without touching anything else", () => {
    sb = makeSandbox();
    seedDefault(sb);
    expect(sh(["--version"]).out.trim()).toMatch(/^\d+\.\d+\.\d+$/);
    expect(sh(["add", "work"]).status).toBe(0);
    const u = sh(["use", "work"]);
    expect(u.status).toBe(0);
    expect(sh(["status"]).out).toContain("Active account: work");
    expect(sh(["use", "default"]).status).toBe(0);
    expect(sb.read(sb.settings)).not.toContain("CLAUDE_CONFIG_DIR");
    expect(sh(["doctor"]).status).toBe(0);
  });
  it("has a node shebang and zero runtime dependencies", () => {
    const text = fs.readFileSync(bin, "utf8");
    expect(text.startsWith("#!/usr/bin/env node")).toBe(true);
    expect(text).not.toMatch(/from ["'](?!node:)[a-z@]/);
    const pkg = JSON.parse(fs.readFileSync(path.resolve(path.dirname(bin), "../package.json"), "utf8")) as { dependencies?: object };
    expect(pkg.dependencies).toBeUndefined();
  });
});
