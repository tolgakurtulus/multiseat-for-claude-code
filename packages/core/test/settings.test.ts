import { describe, expect, it } from "vitest";
import { parse } from "jsonc-parser";
import { ENV_KEY, MultiseatError, hasLegacyBlock, legacyBlockDir, mergeEnvVars, readConfigDir, setConfigDir, stripLegacyBlock } from "../src/index.js";
import { SETTINGS_CRLF, SETTINGS_LF } from "./helpers.js";

const dir = "/home/u/.claude-work";

describe("mergeEnvVars", () => {
  it("creates the entry when missing", () => {
    expect(mergeEnvVars(undefined, dir)).toEqual([{ name: "CLAUDE_CONFIG_DIR", value: dir }]);
    expect(mergeEnvVars(null, dir)).toEqual([{ name: "CLAUDE_CONFIG_DIR", value: dir }]);
  });
  it("returns undefined for clear on nothing", () => {
    expect(mergeEnvVars(undefined, null)).toBeUndefined();
  });
  it("keeps other variables and their order/extra fields", () => {
    const existing = [{ name: "A", value: "1", extra: true }, { name: "CLAUDE_CONFIG_DIR", value: "/old" }, { name: "B", value: "2" }];
    expect(mergeEnvVars(existing, dir)).toEqual([{ name: "A", value: "1", extra: true }, { name: "CLAUDE_CONFIG_DIR", value: dir }, { name: "B", value: "2" }]);
  });
  it("appends when other vars exist", () => {
    expect(mergeEnvVars([{ name: "A", value: "1" }], dir)).toEqual([{ name: "A", value: "1" }, { name: "CLAUDE_CONFIG_DIR", value: dir }]);
  });
  it("removing ours keeps the rest, or drops the key when nothing is left", () => {
    expect(mergeEnvVars([{ name: "A", value: "1" }, { name: "CLAUDE_CONFIG_DIR", value: dir }], null)).toEqual([{ name: "A", value: "1" }]);
    expect(mergeEnvVars([{ name: "CLAUDE_CONFIG_DIR", value: dir }], null)).toBeUndefined();
  });
  it("leaves the user's array alone when there is nothing of ours to remove", () => {
    const existing: unknown[] = [];
    expect(mergeEnvVars(existing, null)).toBe(existing);
  });
  it("collapses duplicate entries of ours", () => {
    const r = mergeEnvVars([{ name: "CLAUDE_CONFIG_DIR", value: "/a" }, { name: "CLAUDE_CONFIG_DIR", value: "/b" }], dir);
    expect(r).toEqual([{ name: "CLAUDE_CONFIG_DIR", value: dir }]);
  });
  it("tolerates non-object entries", () => {
    expect(mergeEnvVars(["junk", 3], dir)).toEqual(["junk", 3, { name: "CLAUDE_CONFIG_DIR", value: dir }]);
  });
  it("rejects a non-array", () => {
    expect(() => mergeEnvVars({}, dir)).toThrowError(MultiseatError);
  });
});

describe("setConfigDir / readConfigDir", () => {
  it("adds the key, keeps comments and every other setting (LF)", () => {
    const out = setConfigDir(SETTINGS_LF, dir);
    expect(out).toContain("// my theme");
    expect(out).not.toContain("\r");
    const obj = parse(out, [], { allowTrailingComma: true }) as Record<string, unknown>;
    expect(obj[ENV_KEY]).toEqual([{ name: "CLAUDE_CONFIG_DIR", value: dir }]);
    expect(obj["editor.fontSize"]).toBe(14);
    expect(readConfigDir(out)).toBe(dir);
  });
  it("preserves CRLF line endings exactly", () => {
    const out = setConfigDir(SETTINGS_CRLF, dir);
    expect(out.match(/\r\n/g)?.length).toBeGreaterThan(SETTINGS_CRLF.match(/\r\n/g)!.length);
    expect(out.replace(/\r\n/g, "")).not.toContain("\n");
    expect(out.replace(/\r\n/g, "")).not.toContain("\r");
  });
  it("preserves a UTF-8 BOM", () => {
    const out = setConfigDir("\uFEFF" + SETTINGS_LF, dir);
    expect(out.startsWith("\uFEFF")).toBe(true);
    expect(readConfigDir(out)).toBe(dir);
  });
  it("replaces an existing value and leaves other env vars", () => {
    const base = `{\n  "${ENV_KEY}": [{ "name": "FOO", "value": "bar" }, { "name": "CLAUDE_CONFIG_DIR", "value": "/old" }]\n}\n`;
    const out = setConfigDir(base, dir);
    const obj = parse(out) as Record<string, { name: string; value: string }[]>;
    expect(obj[ENV_KEY]).toEqual([{ name: "FOO", value: "bar" }, { name: "CLAUDE_CONFIG_DIR", value: dir }]);
  });
  it("clearing removes the key we created and nothing else", () => {
    const withKey = setConfigDir(SETTINGS_LF, dir);
    const cleared = setConfigDir(withKey, null);
    expect(readConfigDir(cleared)).toBeNull();
    expect(parse(cleared, [], { allowTrailingComma: true })).toEqual(parse(SETTINGS_LF, [], { allowTrailingComma: true }));
    expect(cleared).toContain("// my theme");
  });
  it("is a byte-exact no-op when there is nothing to do", () => {
    expect(setConfigDir(SETTINGS_CRLF, null)).toBe(SETTINGS_CRLF);
  });
  it("handles an empty object file", () => {
    const out = setConfigDir("{}", dir);
    expect(readConfigDir(out)).toBe(dir);
  });
  it("handles directories with backslashes and quotes (Windows paths)", () => {
    const win = 'C:\\Users\\a b\\.claude-"x"';
    expect(readConfigDir(setConfigDir("{}", win))).toBe(win);
  });
  it("throws on invalid JSON without producing output", () => {
    expect(() => setConfigDir('{ "a": ', dir)).toThrowError(/Cannot parse/);
    expect(() => readConfigDir("not json")).toThrowError(MultiseatError);
    expect(() => setConfigDir("[]", dir)).toThrowError(MultiseatError);
  });
  it("throws on a wrongly-typed key", () => {
    expect(() => setConfigDir(`{"${ENV_KEY}": "oops"}`, dir)).toThrowError(/not an array/);
  });
  it("readConfigDir returns null for missing/empty/non-array", () => {
    expect(readConfigDir("{}")).toBeNull();
    expect(readConfigDir(`{"${ENV_KEY}": "x"}`)).toBeNull();
    expect(readConfigDir(`{"${ENV_KEY}": [{"name":"CLAUDE_CONFIG_DIR","value":""}]}`)).toBeNull();
  });
});

describe("legacy marker block", () => {
  const legacy = `{\r\n  // claude-hesap:begin\r\n  "${ENV_KEY}": [{ "name": "CLAUDE_CONFIG_DIR", "value": "/home/u/.claude-legacy" }],\r\n  // claude-hesap:end\r\n  "a": 1,\r\n}\r\n`;
  it("detects and reads it", () => {
    expect(hasLegacyBlock(legacy)).toBe(true);
    expect(legacyBlockDir(legacy)).toBe("/home/u/.claude-legacy");
    expect(hasLegacyBlock(SETTINGS_LF)).toBe(false);
    expect(legacyBlockDir(SETTINGS_LF)).toBeNull();
  });
  it("strips it cleanly", () => {
    const out = stripLegacyBlock(legacy);
    expect(out).toBe(`{\r\n  "a": 1,\r\n}\r\n`);
  });
  it("setConfigDir never leaves two keys behind", () => {
    const out = setConfigDir(legacy, "/new");
    expect(out).not.toContain("claude-hesap");
    expect(out.match(new RegExp(ENV_KEY.replace(".", "\\."), "g"))?.length).toBe(1);
    expect(readConfigDir(out)).toBe("/new");
  });
  it("legacyBlockDir returns null for a block without a value", () => {
    expect(legacyBlockDir("// claude-hesap:begin\n// claude-hesap:end\n")).toBeNull();
  });
});
