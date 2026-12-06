/** An error a caller is meant to see: a message, a stable code and an HTTP status. */
export class MailError extends Error {
  /**
   * @param {string} message
   * @param {string} code
   * @param {number} [status]
   */
  constructor(message, code, status = 400) {
    super(message);
    this.name = 'MailError';
    this.code = code;
    this.status = status;
  }
}

/** The SMTP reply code that says the same thing as an HTTP status. */
export function smtpCodeFor(err) {
  if (!(err instanceof MailError)) return 451;
  if (err.code === 'RATE_LIMITED') return 452;
  if (err.code === 'UPSTREAM_FAILED' || err.code === 'UPSTREAM_NOT_CONFIGURED') return 451;
  if (err.code === 'TOO_LARGE') return 552;
  return 554;
}
