import { SecretRedactor } from '../../src/security/SecretRedactor';

describe('SecretRedactor', () => {
  let redactor: SecretRedactor;

  beforeEach(() => {
    redactor = new SecretRedactor();
  });

  it('redacts secrets from a simple string (TH-01, TH-27)', () => {
    redactor.registerSecret('super-secret-api-key', 'API_KEY');
    const input = 'Here is the key: super-secret-api-key for the request.';
    const result = redactor.redactString(input);
    expect(result).toBe('Here is the key: ***REDACTED:API_KEY*** for the request.');
  });

  it('redacts secrets from nested objects', () => {
    redactor.registerSecret('secret-token-123', 'TOKEN');
    const input = {
      user: 'test',
      config: {
        token: 'secret-token-123',
        items: ['a', 'secret-token-123', 'b']
      }
    };
    const result = redactor.redactObject(input);
    expect(result.config.token).toBe('***REDACTED:TOKEN***');
    expect(result.config.items[1]).toBe('***REDACTED:TOKEN***');
  });

  it('handles revocation', () => {
    redactor.registerSecret('temp-secret', 'TEMP');
    expect(redactor.redactString('use temp-secret')).toBe('use ***REDACTED:TEMP***');
    
    redactor.revokeSecret('temp-secret');
    expect(redactor.redactString('use temp-secret')).toBe('use temp-secret');
  });

  it('ignores secrets that are too short to avoid false positives', () => {
    redactor.registerSecret('a', 'SHORT');
    const input = 'a random sentence with a in it.';
    const result = redactor.redactString(input);
    // Because registerSecret guards against length <= 3, 'a' should not be registered.
    expect(result).toBe('a random sentence with a in it.');
  });

  it('shape scanner redacts AWS/Github/Slack/Private Key per 15 §4.2', () => {
    const input = 'key AKIAIOSFODNN7EXAMPLE and ghp_1234567890123456789012 and xoxb-1234567890-abc and -----BEGIN RSA PRIVATE KEY----- and Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4ifQ';
    const result = redactor.redactString(input);
    expect(result).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(result).not.toContain('ghp_');
    expect(result).not.toContain('xoxb-');
    expect(result).not.toContain('BEGIN RSA PRIVATE KEY');
    expect(result).toContain('***REDACTED:');
    expect(redactor.getRedactionCount()).toBeGreaterThan(0);
  });

  it('shape scanner redacts JSON api_key per 15 §4.2', () => {
    const input = '{"api_key": "secret12345", "password": "mypassword"}';
    const result = redactor.redactString(input);
    expect(result).not.toContain('secret12345');
    expect(result).toContain('***REDACTED:JSON_SECRET***');
  });
});
