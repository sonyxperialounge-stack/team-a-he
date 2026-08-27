export class CommandGate {
  /**
   * Validates a string command before execution.
   * Mitigates TH-05 (env enumeration) and TH-07 (shell injection).
   *
   * AUDIT-001/F-016 redesign: word-boundary blacklists (`\bset\b`, `\benv\b`) both broke
   * legitimate commands and missed real evasion ($(...), backticks, quoting). The safe
   * contract now: a string command passes only if it is a SINGLE command with no shell
   * metacharacters and no quotes. Anything richer must be expressed as array-based args
   * (06 §7.1), which never go through a shell interpreter. Env-dump detection is by
   * first-token, not substring.
   */
  private static readonly ENV_DUMP_FIRST_TOKENS = new Set([
    'env', 'printenv', 'set', 'export', 'get-childitem', 'gci'
  ]);

  public static validate(command: string): boolean {
    if (!command || command.trim() === '') return false;
    const trimmed = command.trim();

    // TH-07: shell metacharacters mean composition/substitution/redirection —
    // not safely validatable as a string. Reject; array-based args are the safe path.
    if (/[;|&`$<>]/.test(trimmed)) return false;
    // Quoted command-name evasion (e''nv, "env"): a quote inside the first token
    // hides the command from first-token checks. Quoted *arguments* like
    // `echo 'hello'` are legitimate — only the command name is sensitive.
    const tokens = trimmed.split(/\s+/);
    if (/['"]/.test(tokens[0])) return false;

    // TH-05: env enumeration by first token (not substring — `git config`, `npm set-x` stay usable).
    const first = tokens[0].toLowerCase();
    if (CommandGate.ENV_DUMP_FIRST_TOKENS.has(first)) return false;
    // PowerShell env-drive enumeration.
    if ((first === 'powershell' || first === 'powershell.exe' || first === 'pwsh') && /env:/i.test(trimmed)) {
      return false;
    }
    if (/Get-ChildItem\s+Env:/i.test(trimmed)) return false;

    // Known reverse-shell shapes (defense in depth; metachar rule already catches most).
    if (/nc\s+-e\s+\/bin\//i.test(trimmed)) return false;
    if (/bash\s+-i\s+>&/.test(trimmed)) return false;
    if (/\/dev\/(tcp|udp)\//i.test(trimmed)) return false;

    return true;
  }
}
