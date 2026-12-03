export class HttpException extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** Machine-readable reason the app branches on, e.g. "EMAIL_NOT_VERIFIED" (sent as `code`). */
    public readonly code?: string,
  ) {
    super(message);
    this.name = "HttpException";
  }
}
