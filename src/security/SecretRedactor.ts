export class SecretRedactor {
  private registeredSecrets: Map<string, string> = new Map(); // value -> ref
  private redactionCount = 0;

  // Per 15-OBSERVABILITY-AND-REDACTION.md §4.2 - shape scanner always on
  private shapePatterns: Array<{ regex: RegExp; label: string }> = [
    { regex: /AKIA[0-9A-Z]{16}/g, label: 'AWS_KEY' },
    { regex: /sk-[A-Za-z0-9]{20,}/g, label: 'OPENAI_KEY' },
    { regex: /ghp_[A-Za-z0-9]{20,}/g, label: 'GITHUB_PAT' },
    { regex: /xox[baprs]-[A-Za-z0-9-]{10,}/g, label: 'SLACK_TOKEN' },
    { regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g, label: 'PRIVATE_KEY' },
    { regex: /Bearer [A-Za-z0-9._\-+=/]{20,}/g, label: 'BEARER_TOKEN' },
    { regex: /"(api_key|apiKey|secret|password|token|private_key)"\s*:\s*"[^"]+"/gi, label: 'JSON_SECRET' },
  ];

  /**
   * Registers a secret with a safe reference token.
   * Only the reference will be exposed in standard events.
   */
  public registerSecret(secretValue: string, refToken: string): void {
    if (secretValue && secretValue.trim().length > 3) {
      this.registeredSecrets.set(secretValue, refToken);
    }
  }

  /**
   * Clears a registered secret.
   */
  public revokeSecret(secretValue: string): void {
    this.registeredSecrets.delete(secretValue);
  }

  public getRedactionCount(): number {
    return this.redactionCount;
  }

  public resetCount(): void {
    this.redactionCount = 0;
  }

  /**
   * Scans a string and replaces any known secrets with their reference tokens.
   * Per 15 §4.1 known-value + §4.2 shape scanner (always on)
   * Mitigates TH-01, TH-27. Prefer redact on false positives.
   */
  public redactString(input: string): string {
    if (!input) return input;
    
    let redacted = input;
    let count = 0;

    // 4.1 Known-value redaction (values >=8 chars, held as set)
    for (const [secretValue, refToken] of this.registeredSecrets.entries()) {
      if (secretValue.length >= 8) {
        const before = redacted;
        redacted = redacted.split(secretValue).join(`***REDACTED:${refToken}***`);
        if (redacted !== before) count++;
      }
    }

    // 4.2 Shape scanner - always on, even with no registered secrets
    for (const { regex, label } of this.shapePatterns) {
      const matches = redacted.match(regex);
      if (matches) {
        count += matches.length;
        redacted = redacted.replace(regex, `***REDACTED:${label}***`);
      }
    }
    
    this.redactionCount += count;
    return redacted;
  }

  /**
   * Deeply redacts an object (e.g., event payloads).
   * Per 15 §4: single pipeline used by events, logs, transcripts, exports, doctor
   */
  public redactObject(obj: any): any {
    if (!obj) return obj;
    if (typeof obj === 'string') return this.redactString(obj);
    
    if (Array.isArray(obj)) {
      return obj.map(item => this.redactObject(item));
    }
    
    if (typeof obj === 'object') {
      const result: any = {};
      for (const key of Object.keys(obj)) {
        result[key] = this.redactObject(obj[key]);
      }
      return result;
    }
    
    return obj;
  }
}
