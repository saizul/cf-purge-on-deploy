/** Replaces every occurrence of each secret in `text` with `[REDACTED]`. */
export function redact(text: string, secrets: ReadonlyArray<string | undefined>): string {
  let out = text;
  for (const secret of secrets) {
    if (!secret || secret.length < 4) continue;
    out = out.split(secret).join('[REDACTED]');
  }
  return out;
}

/** Masks a secret for display: keeps only its length, never its characters. */
export function maskSecret(secret: string | undefined): string {
  if (!secret) return '(not set)';
  return `(set, ${secret.length} chars)`;
}
