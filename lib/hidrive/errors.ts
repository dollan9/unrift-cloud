export class HiDriveError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = "HiDriveError";
    this.code = code;
  }
}

export class HiDriveConfigError extends HiDriveError {
  constructor(message: string) {
    super(message, "CONFIG");
    this.name = "HiDriveConfigError";
  }
}

export class HiDriveOAuthError extends HiDriveError {
  readonly oauthError: string;
  readonly status: number | null;

  constructor(message: string, oauthError: string, status: number | null = null) {
    super(message, "OAUTH");
    this.name = "HiDriveOAuthError";
    this.oauthError = oauthError;
    this.status = status;
  }
}

export class HiDriveApiError extends HiDriveError {
  readonly status: number;
  readonly remoteCode: string | null;

  constructor(message: string, code: string, status: number, remoteCode: string | null = null) {
    super(message, code);
    this.name = "HiDriveApiError";
    this.status = status;
    this.remoteCode = remoteCode;
  }
}

export class HiDriveTokenStoreError extends HiDriveError {
  constructor(message: string, code = "TOKEN_STORE") {
    super(message, code);
    this.name = "HiDriveTokenStoreError";
  }
}

export class HiDriveConfirmationError extends HiDriveError {
  constructor(message: string) {
    super(message, "CONFIRMATION_REQUIRED");
    this.name = "HiDriveConfirmationError";
  }
}

const STATUS_MESSAGES: Record<number, { message: string; code: string }> = {
  400: { message: "HiDrive rejected the request.", code: "BAD_REQUEST" },
  401: { message: "HiDrive rejected the access token.", code: "UNAUTHORIZED" },
  403: { message: "HiDrive denied access to this object.", code: "FORBIDDEN" },
  404: { message: "The object does not exist on HiDrive.", code: "NOT_FOUND" },
  409: { message: "The object conflicts with the current HiDrive state.", code: "CONFLICT" },
  413: { message: "The file is too large for HiDrive.", code: "TOO_LARGE" },
  415: { message: "HiDrive does not support this media type.", code: "UNSUPPORTED_MEDIA" },
  422: { message: "HiDrive could not process this object.", code: "UNPROCESSABLE" },
  500: { message: "HiDrive reported an internal error.", code: "UPSTREAM_ERROR" },
  504: { message: "HiDrive did not answer in time.", code: "UPSTREAM_TIMEOUT" },
  507: { message: "HiDrive has insufficient storage.", code: "INSUFFICIENT_STORAGE" },
};

export function apiErrorForStatus(status: number, remoteCode: string | null): HiDriveApiError {
  const known = STATUS_MESSAGES[status] ?? {
    message: `HiDrive answered with ${status}.`,
    code: `HTTP_${status}`,
  };
  return new HiDriveApiError(known.message, known.code, status, remoteCode);
}

const OAUTH_MESSAGES: Record<string, string> = {
  invalid_request: "HiDrive rejected the authorization request.",
  invalid_client: "HiDrive rejected the client credentials.",
  invalid_grant: "The HiDrive authorization code is invalid or expired.",
  invalid_token: "The HiDrive token is no longer valid.",
  unauthorized_client: "This HiDrive app cannot use the authorization code flow.",
  access_denied: "HiDrive access was not granted.",
};

export function oauthErrorFor(
  oauthError: string,
  status: number | null = null,
): HiDriveOAuthError {
  return new HiDriveOAuthError(
    OAUTH_MESSAGES[oauthError] ?? "The HiDrive authorization failed.",
    oauthError,
    status,
  );
}

export function messageForError(error: unknown): string {
  if (error instanceof HiDriveError) return error.message;
  return "The HiDrive request failed.";
}
