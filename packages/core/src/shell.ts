import { MultiseatError } from "./errors.js";

export type ShellKind = "posix" | "fish" | "powershell" | "cmd";

/** Quote a value for a POSIX shell (single quotes; embedded ' becomes '\''). */
export function quotePosix(v: string): string {
  return `'${v.replace(/'/g, `'\\''`)}'`;
}

export function quoteFish(v: string): string {
  return `'${v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

export function quotePowerShell(v: string): string {
  return `'${v.replace(/'/g, "''")}'`;
}

/** Statement that sets CLAUDE_CONFIG_DIR in the given shell (for `eval "$(multiseat env NAME)"`). */
export function envStatement(dir: string | null, shell: ShellKind): string {
  const N = "CLAUDE_CONFIG_DIR";
  if (dir !== null && /[\r\n\0]/.test(dir)) throw new MultiseatError("INVALID_DIR", "Directory contains control characters");
  switch (shell) {
    case "posix":
      return dir === null ? `unset ${N}` : `export ${N}=${quotePosix(dir)}`;
    case "fish":
      return dir === null ? `set -e ${N}` : `set -gx ${N} ${quoteFish(dir)}`;
    case "powershell":
      return dir === null ? `Remove-Item Env:${N} -ErrorAction SilentlyContinue` : `$env:${N} = ${quotePowerShell(dir)}`;
    case "cmd":
      if (dir !== null && /["%^&|<>]/.test(dir)) throw new MultiseatError("INVALID_DIR", "Directory contains characters cmd.exe cannot set safely");
      return dir === null ? `set ${N}=` : `set "${N}=${dir}"`;
  }
}

export function detectShell(platform: NodeJS.Platform, vars: Record<string, string | undefined>): ShellKind {
  const sh = vars["SHELL"] ?? "";
  if (/fish$/.test(sh)) return "fish";
  if (platform === "win32") return vars["PSModulePath"] ? "powershell" : "cmd";
  return "posix";
}
