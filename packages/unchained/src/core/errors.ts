/** An error that is safe to show to the caller. Anything else becomes a generic 500. */
export class AppError extends Error {
  constructor(
    readonly code:
      | "unauthenticated"
      | "forbidden"
      | "mfa_required"
      | "not_found"
      | "invalid"
      | "conflict"
      | "rate_limited"
      | "unavailable"
      /** It may or may not have been done. */
      | "unknown",
    message: string,
  ) {
    super(message);
  }
  get status(): number {
    return {
      unauthenticated: 401,
      forbidden: 403,
      mfa_required: 403,
      not_found: 404,
      invalid: 422,
      conflict: 409,
      rate_limited: 429,
      unavailable: 503,
      // Not 502 or 504: some proxies replace those with a page of their own.
      unknown: 500,
    }[this.code];
  }
}
export const notFound = () =>
  new AppError("not_found", "Not found, or you don't have access to it.");
