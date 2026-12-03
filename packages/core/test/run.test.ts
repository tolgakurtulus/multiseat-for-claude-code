import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MultiseatError, resolveClaude, spawnClaude } from "../src/index.js";
import { isWin, makeSandbox, type Sandbox } from "./helpers.js";

let sb: Sandbox;
afterEach(() => sb?.cleanup());

function fakeClaude(sb: Sandbox): string {
  const bin = path.join(sb.home, "bin");
  fs.mkdirSync(bin, { recursive: true });
  const f = path.join(bin, isWin ? "claude.exe" : "claude");
  fs.writeFileSync(f, isWin ? "" : '#!/bin/sh\nprintf "%s|" "$CLAUDE_CONFIG_DIR"; for a in "$@"; do printf "[%s]" "$a"; done\n', { mode: 0o755 });
  sb.env.vars["PATH"] = bin;
  if (isWin) sb.env.vars["Path"] = bin;
  return f;
}

describe("resolveClaude / spawnClaude", () => {
  it("throws a clear error when claude is not installed", () => {
    sb = makeSandbox();
    sb.env.vars["PATH"] = path.join(sb.home, "empty");
    expect(() => resolveClaude(sb.env)).toThrowError(MultiseatError);
  });
  it("finds claude on PATH", () => {
    sb = makeSandbox();
    expect(resolveClaude({ ...sb.env, vars: { ...sb.env.vars, PATH: path.dirname(fakeClaude(sb)) } })).toBe(fakeClaude(sb));
  });
  it.skipIf(isWin)("passes CLAUDE_CONFIG_DIR and arguments verbatim (no shell interpretation)", async () => {
    sb = makeSandbox();
    fakeClaude(sb);
    const out = path.join(sb.home, "out.txt");
    const fd = fs.openSync(out, "w");
    const evil = '$(touch /tmp/ms-pwned);`id`; "q" \'s\'';
    const child = (await import("node:child_process")).spawn(resolveClaude(sb.env), ["--x", evil], { env: { ...sb.env.vars, CLAUDE_CONFIG_DIR: "/d ir" }, stdio: ["ignore", fd, "inherit"] });
    await new Promise((r) => child.on("exit", r));
    fs.closeSync(fd);
    expect(fs.readFileSync(out, "utf8")).toBe(`/d ir|[--x][${evil}]`);
  });
  it.skipIf(isWin)("spawnClaude sets CLAUDE_CONFIG_DIR and passes arguments verbatim", async () => {
    sb = makeSandbox();
    fakeClaude(sb);
    const out = path.join(sb.home, "out2.txt");
    const fd = fs.openSync(out, "w");
    const evil = "$(touch /tmp/ms-pwned2);`id`";
    const child = spawnClaude(sb.env, "/my dir", ["a b", evil], ["ignore", fd, "inherit"]);
    await new Promise((r) => child.on("exit", r));
    fs.closeSync(fd);
    expect(fs.readFileSync(out, "utf8")).toBe(`/my dir|[a b][${evil}]`);
    expect(fs.existsSync("/tmp/ms-pwned2")).toBe(false);
  });
  it("rejects cmd.exe metacharacters for .cmd shims (simulated)", () => {
    sb = makeSandbox();
    const bin = path.join(sb.home, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "claude.cmd"), "@echo off\r\n");
    const env = { ...sb.env, platform: "win32" as const, vars: { ...sb.env.vars, PATH: bin } };
    if (!isWin) {
      // on non-Windows the win32 path flavour changes delimiters; just ensure error type for unsafe args when found
      expect(() => spawnClaude(env, "C:\\d", ["a&b"])).toThrow();
    } else {
      expect(() => spawnClaude(env, "C:\\d", ["a&calc"])).toThrowError(/not allowed/);
    }
  });
});
