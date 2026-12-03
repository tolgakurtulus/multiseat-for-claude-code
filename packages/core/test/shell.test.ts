import { describe, expect, it } from "vitest";
import { MultiseatError, detectShell, envStatement, quoteFish, quotePosix, quotePowerShell } from "../src/index.js";

describe("shell quoting", () => {
  it("posix: single quotes, embedded quote escaped", () => {
    expect(quotePosix("/a b/c")).toBe("'/a b/c'");
    expect(quotePosix("it's")).toBe(`'it'\\''s'`);
  });
  it("posix: command-substitution payloads stay inert", () => {
    expect(envStatement("/x/$(touch pwned)`id`;rm -rf ~", "posix")).toBe("export CLAUDE_CONFIG_DIR='/x/$(touch pwned)`id`;rm -rf ~'");
  });
  it("fish / powershell escaping", () => {
    expect(quoteFish("a'b\\c")).toBe("'a\\'b\\\\c'");
    expect(quotePowerShell("a'b")).toBe("'a''b'");
  });
  it("statements for each shell", () => {
    expect(envStatement(null, "posix")).toBe("unset CLAUDE_CONFIG_DIR");
    expect(envStatement("/d", "fish")).toBe("set -gx CLAUDE_CONFIG_DIR '/d'");
    expect(envStatement(null, "fish")).toBe("set -e CLAUDE_CONFIG_DIR");
    expect(envStatement("C:\\d", "powershell")).toBe("$env:CLAUDE_CONFIG_DIR = 'C:\\d'");
    expect(envStatement(null, "powershell")).toContain("Remove-Item");
    expect(envStatement("C:\\d", "cmd")).toBe('set "CLAUDE_CONFIG_DIR=C:\\d"');
    expect(envStatement(null, "cmd")).toBe("set CLAUDE_CONFIG_DIR=");
  });
  it("rejects dangerous directories", () => {
    expect(() => envStatement("/a\nb", "posix")).toThrowError(MultiseatError);
    expect(() => envStatement('C:\\a&calc', "cmd")).toThrowError(MultiseatError);
    expect(() => envStatement("C:\\a%PATH%", "cmd")).toThrowError(MultiseatError);
  });
  it("detects the shell", () => {
    expect(detectShell("linux", { SHELL: "/usr/bin/fish" })).toBe("fish");
    expect(detectShell("linux", { SHELL: "/bin/zsh" })).toBe("posix");
    expect(detectShell("win32", { PSModulePath: "x" })).toBe("powershell");
    expect(detectShell("win32", {})).toBe("cmd");
  });
});
