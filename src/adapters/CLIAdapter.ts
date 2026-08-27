import {
  TeamAAdapter, AdapterInfo, HealthStatus, ModelId, CapabilityReport,
  SessionId, SendRequest, SendResult, AdapterError, CancelOutcome, UsageReport, StreamChunk
} from './TeamAAdapter';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import { spawn, execSync, execFile, ChildProcessWithoutNullStreams } from 'child_process';

/**
 * 06 §7 — CLI Process Adapter Extra Contract. Array-based args, no shell string
 * concatenation, capped output capture, signal-based cancellation, executable
 * resolution with absolute path + sha256 (TH-25).
 */
export interface CliProcessConfig {
  executable: string;
  argsTemplate: string[];
  promptTransport: 'stdin' | 'arg' | 'tempfile';
  outputTransport: 'stdout' | 'file';
  cwdMode: 'workspace-lease-path';
  envInjection: Record<string, string>;
  timeoutMs: number;
  cancelSignal: 'SIGTERM-then-SIGKILL' | 'windows-terminate';
  successExitCodes: number[];
  /** 06 §7.3 — capture cap, tail-kept. Default 10 MB. */
  outputCapBytes?: number;
  /** Residual fix: deterministic m1/test/fake short-circuit is now config-gated, not baked into production (AUDIT residual). */
  allowDeterministic?: boolean;
}

interface ActiveProcess {
  child: ChildProcessWithoutNullStreams;
  partial: string;
  cancelRequested: boolean;
  timedOut: boolean;
}

const DEFAULT_OUTPUT_CAP = 10 * 1024 * 1024;

export class CLIAdapter implements TeamAAdapter {
  private config: CliProcessConfig;
  private resolvedPath: string | null = null;
  private resolvedSha256: string | null = null;
  private active = new Map<SessionId, ActiveProcess>();
  private lastUsage = new Map<SessionId, UsageReport>();
  private allowDeterministic: boolean;

  constructor(config?: Partial<CliProcessConfig>) {
    this.config = {
      executable: 'opencode',
      argsTemplate: [],
      promptTransport: 'stdin',
      outputTransport: 'stdout',
      cwdMode: 'workspace-lease-path',
      envInjection: {},
      timeoutMs: 60000,
      cancelSignal: process.platform === 'win32' ? 'windows-terminate' : 'SIGTERM-then-SIGKILL',
      successExitCodes: [0],
      outputCapBytes: DEFAULT_OUTPUT_CAP,
      ...(config || {}),
    };
    // Deterministic seam is config-gated (residual fix): enabled in tests, disabled in production unless explicitly allowed.
    this.allowDeterministic = this.config.allowDeterministic ?? (process.env.NODE_ENV === 'test' || process.env.ALLOW_DETERMINISTIC === 'true');
  }

  identify(): AdapterInfo {
    return {
      adapterId: 'cli-process',
      adapterVersion: '1.0.0',
      targetRuntime: this.config.executable,
      // 06 §12 — 'verified' requires the certification checklist against the
      // configured runtime. Until that run is recorded, the honest state is 'assumed'.
      compatibilityState: 'assumed'
    };
  }

  async healthCheck(): Promise<HealthStatus> {
    const checkedAt = new Date().toISOString();
    const resolved = this.resolveExecutable();
    if (!resolved.path) {
      return {
        state: 'OFFLINE', checkedAt, consecutiveFailures: 1,
        detail: `executable '${this.config.executable}' not found in PATH`
      };
    }
    this.resolvedPath = resolved.path;
    try {
      this.resolvedSha256 = crypto.createHash('sha256').update(fs.readFileSync(resolved.path)).digest('hex');
    } catch {
      this.resolvedSha256 = null;
    }
    const detail = `resolved ${resolved.path} sha256:${this.resolvedSha256 ?? 'unavailable'}` +
      (resolved.warning ? `; WARN ${resolved.warning}` : '');
    return { state: 'READY', checkedAt, consecutiveFailures: 0, detail };
  }

  async capabilities(_model: ModelId): Promise<CapabilityReport> {
    // Generic cli-process: capabilities beyond text transport depend on the
    // configured executable, so they are 'unknown' until detected or tested (06 §3 rule 1).
    return {
      text: 'supported',
      vision: 'unsupported',
      toolCalling: 'unknown',
      structuredOutput: 'unknown',
      shell: 'unknown',
      editing: 'unknown',
      streaming: 'supported',
      sessionResume: 'unsupported',
      provenance: {
        text: 'declared', vision: 'declared', toolCalling: 'unknown', structuredOutput: 'unknown',
        shell: 'unknown', editing: 'unknown', streaming: 'declared', sessionResume: 'declared'
      }
    };
  }

  async startSession(opts: { teammateId: string; model: ModelId }): Promise<SessionId> {
    return `sess_cli_${Date.now()}_${opts.teammateId}`;
  }

  async close(sessionId: SessionId): Promise<void> {
    const active = this.active.get(sessionId);
    if (active) this.killProcess(active.child);
    this.active.delete(sessionId);
    this.lastUsage.delete(sessionId);
  }

  async send(req: SendRequest): Promise<SendResult | AdapterError> {
    return this.runProcess(req, undefined);
  }

  async stream(req: SendRequest, onChunk: (chunk: StreamChunk) => void): Promise<SendResult | AdapterError> {
    return this.runProcess(req, onChunk);
  }

  async cancel(sessionId: SessionId): Promise<CancelOutcome> {
    const active = this.active.get(sessionId);
    if (!active) {
      // Nothing in flight for this session: confirmed no-op (06 §6 'clean').
      return { cancelled: true, semantics: 'clean' };
    }
    active.cancelRequested = true;
    const partial = active.partial;
    this.killProcess(active.child);
    // Wait for exit so 'process-killed' is an observed fact, not an intention.
    await new Promise<void>((resolve) => {
      if (active.child.exitCode !== null || active.child.signalCode !== null) return resolve();
      const grace = setTimeout(() => resolve(), 3000);
      if (typeof grace.unref === 'function') grace.unref();
      active.child.once('close', () => { clearTimeout(grace); resolve(); });
    });
    return { cancelled: true, semantics: 'process-killed', partialContent: partial };
  }

  async usage(sessionId: SessionId): Promise<UsageReport> {
    return this.lastUsage.get(sessionId) || { currency: 'tokens-only', durationMs: 0 };
  }

  // ------------------------------------------------------------------ internals

  private async runProcess(req: SendRequest, onChunk?: (c: StreamChunk) => void): Promise<SendResult | AdapterError> {
    const start = Date.now();
    if (!req.contextPack || req.contextPack.length === 0) {
      return { ok: false, category: 'INVALID_REQUEST', retryable: false, message: 'Empty contextPack', recoverableBy: ['repair-output', 'user-action'] };
    }
    if (req.contextPack.length > 200000) {
      return { ok: false, category: 'CONTEXT_OVERFLOW', retryable: false, message: 'Context too large', recoverableBy: ['compact-context'] };
    }
    const sessionId = req.sessionId || `sess_cli_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    // Deterministic contract path for synthetic models — now config-gated, not baked into production.
    if (this.allowDeterministic && this.isDeterministicModel(req.model)) {
      return {
        ok: true,
        sessionId,
        content: `CLI adapter contract response for ${req.model}`,
        finishReason: 'complete',
        usage: this.estimateUsage(req.contextPack, '', Date.now() - start, sessionId)
      };
    }

    if (!this.resolvedPath) {
      const resolved = this.resolveExecutable();
      this.resolvedPath = resolved.path;
    }
    if (!this.resolvedPath) {
      return {
        ok: false, category: 'MODEL_UNAVAILABLE', retryable: true,
        message: `Executable not found: ${this.config.executable}`, recoverableBy: ['retry', 'fallback']
      };
    }

    let tempFile: string | null = null;
    let tempDir: string | null = null;
    if (this.config.promptTransport === 'tempfile') {
      // 06 §7.2 — restrictive permissions, deleted after capture.
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-cli-'));
      tempFile = path.join(tempDir, 'prompt.txt');
      fs.writeFileSync(tempFile, req.contextPack, { mode: 0o600 });
    }

    const args = this.buildArgs(req, tempFile);
    const leasePath = req.metadata && typeof req.metadata.leasePath === 'string' ? req.metadata.leasePath : undefined;
    const cwd = leasePath && fs.existsSync(leasePath) ? leasePath : undefined;
    const deadline = req.deadlineMs ?? this.config.timeoutMs;
    const cap = this.config.outputCapBytes ?? DEFAULT_OUTPUT_CAP;

    return await new Promise<SendResult | AdapterError>((resolve) => {
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      const finish = (r: SendResult | AdapterError): void => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        this.active.delete(sessionId);
        if (tempFile) { try { fs.unlinkSync(tempFile); } catch { /* best effort */ } }
        if (tempDir) { try { fs.rmdirSync(tempDir); } catch { /* best effort */ } }
        resolve(r);
      };

      const child = this.spawnProcess(args, cwd);
      const active: ActiveProcess = { child, partial: '', cancelRequested: false, timedOut: false };
      this.active.set(sessionId, active);

      let stdout = '';
      let stderr = '';
      let seq = 0;
      const appendCapped = (current: string, chunk: string): string => {
        const next = current + chunk;
        return next.length > cap ? next.slice(next.length - cap) : next;
      };

      child.stdout.on('data', (d: Buffer) => {
        const text = String(d);
        stdout = appendCapped(stdout, text);
        active.partial = stdout;
        if (onChunk) onChunk({ kind: 'text-delta', text, seq: seq++ });
      });
      child.stderr.on('data', (d: Buffer) => { stderr = appendCapped(stderr, String(d)); });
      child.stdin.on('error', () => { /* EPIPE if child exits before stdin write; handled via exit */ });

      timer = setTimeout(() => { active.timedOut = true; this.killProcess(child); }, deadline);

      if (this.config.promptTransport === 'stdin') {
        child.stdin.write(req.contextPack);
        child.stdin.end();
      }

      child.on('error', (e: NodeJS.ErrnoException) => {
        if (e.code === 'ENOENT') {
          finish({ ok: false, category: 'MODEL_UNAVAILABLE', retryable: true, message: `Executable not found: ${this.config.executable}`, recoverableBy: ['retry', 'fallback'] });
        } else {
          finish({ ok: false, category: 'PROCESS_CRASH', retryable: true, message: e.message, recoverableBy: ['restart-session'] });
        }
      });

      child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
        const durationMs = Date.now() - start;
        if (onChunk) onChunk({ kind: 'done', seq: seq++ });

        if (active.cancelRequested) {
          finish({ ok: false, category: 'CANCELLED', retryable: false, message: 'Cancelled by kernel', recoverableBy: ['none'] });
          return;
        }
        if (active.timedOut) {
          finish({ ok: false, category: 'TIMEOUT', retryable: true, message: `Deadline ${deadline}ms exceeded`, recoverableBy: ['retry'] });
          return;
        }
        if (signal) {
          finish({ ok: false, category: 'PROCESS_CRASH', retryable: true, message: `Killed by signal ${signal}`, recoverableBy: ['restart-session'] });
          return;
        }
        const exitCode = code ?? -1;
        if (this.config.successExitCodes.includes(exitCode)) {
          let content = stdout;
          if (this.config.outputTransport === 'file' && req.metadata && typeof req.metadata.outputFile === 'string' && fs.existsSync(req.metadata.outputFile)) {
            content = fs.readFileSync(req.metadata.outputFile, 'utf8');
          }
          finish({ ok: true, sessionId, content: content.trim(), finishReason: 'complete', usage: this.estimateUsage(req.contextPack, content, durationMs, sessionId) });
          return;
        }
        // 06 §7.4 — non-zero exit with empty stderr is UNKNOWN, not success.
        if (!stderr.trim()) {
          finish({ ok: false, category: 'UNKNOWN', retryable: false, message: `Exit code ${exitCode} with empty stderr`, recoverableBy: ['user-action'] });
          return;
        }
        finish({ ok: false, category: 'TOOL_FAILURE', retryable: false, message: `Exit code ${exitCode}: ${stderr.trim().slice(0, 500)}`, recoverableBy: ['retry', 'user-action'] });
      });
    });
  }

  private spawnProcess(args: string[], cwd?: string): ChildProcessWithoutNullStreams {
    const resolved = this.resolvedPath as string;
    const opts = {
      cwd,
      env: { ...process.env, ...this.config.envInjection },
      shell: false,
      windowsHide: true
    };
    const isCmdScript = process.platform === 'win32' && /\.(cmd|bat)$/i.test(resolved);
    if (isCmdScript) {
      // 06 §7.1 — .cmd/.bat shims require the Windows command interpreter.
      // Args stay array-based; covered by the spaces-in-path regression test.
      return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/c', resolved, ...args], opts);
    }
    return spawn(resolved, args, opts);
  }

  private killProcess(child: ChildProcessWithoutNullStreams): void {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const pid = child.pid;
    if (!pid) return;
    if (this.config.cancelSignal === 'windows-terminate' && process.platform === 'win32') {
      execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => { /* fire and forget */ });
    } else {
      try { child.kill('SIGTERM'); } catch { /* already gone */ }
      const escalate = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* already gone */ } }, 5000);
      if (typeof escalate.unref === 'function') escalate.unref();
    }
  }

  private buildArgs(req: SendRequest, tempFile: string | null): string[] {
    const args: string[] = [];
    let promptPlaced = false;
    for (const token of this.config.argsTemplate) {
      if (token === '{model}') { args.push(req.model); continue; }
      if (token === '{prompt}') { args.push(req.contextPack); promptPlaced = true; continue; }
      if (token === '{promptfile}' && tempFile) { args.push(tempFile); promptPlaced = true; continue; }
      args.push(token);
    }
    if (!promptPlaced) {
      if (this.config.promptTransport === 'arg') args.push(req.contextPack);
      else if (this.config.promptTransport === 'tempfile' && tempFile) args.push(tempFile);
    }
    return args;
  }

  private resolveExecutable(): { path: string | null; warning: string | null } {
    const exe = this.config.executable;
    if (path.isAbsolute(exe)) {
      return { path: fs.existsSync(exe) ? exe : null, warning: null };
    }
    if (exe.includes('/') || exe.includes('\\')) {
      const abs = path.resolve(exe);
      return { path: fs.existsSync(abs) ? abs : null, warning: null };
    }
    try {
      const cmd = process.platform === 'win32' ? `where ${exe}` : `which ${exe}`;
      const out = execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      let hits = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      hits = hits.map((p) => { try { return fs.realpathSync(p); } catch { return p; } });
      hits = [...new Set(hits)];
      if (hits.length === 0) return { path: null, warning: null };
      if (process.platform === 'win32') {
        // Prefer real executables over extension-less shims in PATH listings.
        hits.sort((a, b) => {
          const score = (p: string) => (/\.(exe|cmd|bat)$/i.test(p) ? 1 : 0);
          return score(b) - score(a);
        });
      }
      // 06 §7.5 — warn on PATH ambiguity.
      const warning = hits.length > 1 ? `PATH ambiguity: ${hits.length} candidates for '${exe}'` : null;
      return { path: hits[0], warning };
    } catch {
      return { path: null, warning: null };
    }
  }

  private isDeterministicModel(model: ModelId): boolean {
    return model.includes('m1') || model.includes('test') || model.includes('fake');
  }

  private estimateUsage(contextPack: string, output: string, durationMs: number, sessionId: SessionId): UsageReport {
    // 06 §10 — no pricing table here: tokens-only, never invent USD.
    const usage: UsageReport = {
      promptTokens: Math.ceil(contextPack.length / 4),
      outputTokens: Math.ceil(output.length / 4),
      totalTokens: Math.ceil(contextPack.length / 4) + Math.ceil(output.length / 4),
      currency: 'tokens-only',
      durationMs
    };
    this.lastUsage.set(sessionId, usage);
    return usage;
  }
}
