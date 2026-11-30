/** Base class for every error thrown by this package. */
export class PurgeError extends Error {
  override readonly name: string = 'PurgeError';
}

/** The configuration file or command-line options are invalid. */
export class ConfigError extends PurgeError {
  override readonly name = 'ConfigError';
}

/** A git command failed (for example an unknown ref or a shallow clone). */
export class GitError extends PurgeError {
  override readonly name = 'GitError';
}

export interface CloudflareErrorDetail {
  code: number;
  message: string;
}

/** Cloudflare returned an error, or the request could not be completed after retries. */
export class CloudflareApiError extends PurgeError {
  override readonly name = 'CloudflareApiError';
  readonly status: number | undefined;
  readonly errors: CloudflareErrorDetail[];
  readonly attempts: number;

  constructor(message: string, options: { status?: number; errors?: CloudflareErrorDetail[]; attempts: number }) {
    super(message);
    this.status = options.status;
    this.errors = options.errors ?? [];
    this.attempts = options.attempts;
  }
}
