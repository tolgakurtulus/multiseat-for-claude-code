export type ErrorCode =
  | "INVALID_NAME"
  | "INVALID_DIR"
  | "RESERVED_NAME"
  | "UNKNOWN_ACCOUNT"
  | "ACCOUNT_EXISTS"
  | "ACCOUNT_ACTIVE"
  | "SETTINGS_PARSE"
  | "SETTINGS_SHAPE"
  | "REGISTRY_CORRUPT"
  | "UNSAFE_SHARE"
  | "NO_EDITORS"
  | "INCONSISTENT"
  | "CLAUDE_NOT_FOUND"
  | "UNSAFE_ARGUMENT";

/** Error with a stable machine-readable code and an optional hint for the user. */
export class MultiseatError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly hint?: string,
  ) {
    super(message);
    this.name = "MultiseatError";
  }
}
