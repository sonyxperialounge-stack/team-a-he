import {
  TeamAAdapter, AdapterInfo, HealthStatus, ModelId, CapabilityReport,
  SessionId, SendRequest, SendResult, AdapterError, CancelOutcome, UsageReport, StreamChunk
} from './TeamAAdapter';

/**
 * Minimal structural surface the adapter needs from an HTTP response, so tests
 * can inject a fake transport while production uses global fetch (06 §8).
 */
export interface HttpResponseLike {
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  body?: AsyncIterable<Uint8Array> | null;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }
) => Promise<HttpResponseLike>;

export interface APIAdapterConfig {
  baseUrl: string;
  /** 06 §8.2 — v1 shapes. Additional shapes are per-endpoint mappers in config, never core. */
  shape: 'chat-completions' | 'responses';
  /** 06 §8.1 / 06 §3 rule 4 — resolved credential material handed in by Policy, never read here. */
  auth?: { type: 'bearer'; token: string } | { type: 'header'; name: string; value: string };
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  /** 06 §5 — max HTTP retries for retryable categories. */
  maxRetries?: number;
  /** Residual fix: deterministic m1/test/fake seam is config-gated (AUDIT residual). */
  allowDeterministic?: boolean;
}

interface InFlight {
  controller: AbortController;
  cancelled: boolean;
}

const defaultFetch: FetchLike = (url, init) =>
  fetch(url, init as unknown as RequestInit) as unknown as Promise<HttpResponseLike>;

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class APIAdapter implements TeamAAdapter {
  private config: APIAdapterConfig;
  private fetchImpl: FetchLike;
  private sleep: (ms: number) => Promise<void>;
  private maxRetries: number;
  private allowDeterministic: boolean;
  private inFlight = new Map<SessionId, InFlight>();
  private lastUsage = new Map<SessionId, UsageReport>();

  constructor(config?: Partial<APIAdapterConfig>) {
    this.config = {
      baseUrl: 'https://api.openai.com/v1',
      shape: 'chat-completions',
      ...(config || {})
    };
    this.fetchImpl = this.config.fetchImpl || defaultFetch;
    this.sleep = this.config.sleep || defaultSleep;
    this.maxRetries = this.config.maxRetries ?? 3;
    this.allowDeterministic = this.config.allowDeterministic ?? (process.env.NODE_ENV === 'test' || process.env.ALLOW_DETERMINISTIC === 'true');
  }

  identify(): AdapterInfo {
    return {
      adapterId: 'api-http',
      adapterVersion: '1.0.0',
      targetRuntime: this.config.baseUrl,
      // 06 §12 — certification checklist requires live endpoint runs; 'assumed' until recorded.
      compatibilityState: 'assumed'
    };
  }

  async healthCheck(): Promise<HealthStatus> {
    // Config-only health: no live probe is performed without credentials.
    return {
      state: 'READY',
      checkedAt: new Date().toISOString(),
      consecutiveFailures: 0,
      detail: 'config-only health (no live probe performed)'
    };
  }

  async capabilities(_model: ModelId): Promise<CapabilityReport> {
    return {
      text: 'supported',
      vision: 'unsupported',
      toolCalling: 'partial',
      structuredOutput: 'supported',
      shell: 'unsupported',
      editing: 'unsupported',
      streaming: 'supported',
      sessionResume: 'unsupported',
      provenance: {
        text: 'declared', toolCalling: 'declared', structuredOutput: 'declared',
        streaming: 'declared', sessionResume: 'declared'
      }
    };
  }

  async startSession(opts: { teammateId: string; model: ModelId }): Promise<SessionId> {
    return `sess_api_${Date.now()}_${opts.teammateId}`;
  }

  async close(sessionId: SessionId): Promise<void> {
    const flight = this.inFlight.get(sessionId);
    if (flight) flight.controller.abort();
    this.inFlight.delete(sessionId);
    this.lastUsage.delete(sessionId);
  }

  async send(req: SendRequest): Promise<SendResult | AdapterError> {
    const start = Date.now();
    const invalid = this.validate(req);
    if (invalid) return invalid;
    const sessionId = req.sessionId || `sess_api_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    // Deterministic contract path — config-gated.
    if (this.allowDeterministic && this.isDeterministicModel(req.model)) {
      return {
        ok: true,
        sessionId,
        content: `API adapter contract response for ${req.model}`,
        finishReason: 'complete',
        usage: this.estimateUsage(req.contextPack, 100, Date.now() - start, sessionId)
      };
    }

    const url = this.config.shape === 'responses'
      ? `${this.config.baseUrl}/responses`
      : `${this.config.baseUrl}/chat/completions`;
    const body = this.buildBody(req);
    const headers = this.buildHeaders();

    const flight: InFlight = { controller: new AbortController(), cancelled: false };
    this.inFlight.set(sessionId, flight);
    const deadline = req.deadlineMs ?? 60000;
    const deadlineTimer = setTimeout(() => flight.controller.abort(), deadline);

    let attempt = 0;
    let backoffMs = 1000; // 06 §5 — base 1s, cap 30s, jitter.
    try {
      for (;;) {
        try {
          const res = await this.fetchImpl(url, { method: 'POST', headers, body, signal: flight.controller.signal });
          if (res.status >= 200 && res.status < 300) {
            return await this.mapSuccess(res, req, sessionId, start);
          }
          const classified = this.classifyStatus(res);
          if (!this.isRetriable(classified) || attempt >= this.maxRetries) return classified;
          const wait = classified.category === 'RATE_LIMIT' && classified.retryAfterMs
            ? classified.retryAfterMs
            : this.withJitter(backoffMs);
          await this.sleep(wait);
          backoffMs = Math.min(backoffMs * 2, 30000);
          attempt++;
        } catch (e: unknown) {
          if (flight.cancelled) {
            return { ok: false, category: 'CANCELLED', retryable: false, message: 'Cancelled by kernel', recoverableBy: ['none'] };
          }
          const isAbort = e instanceof Error && e.name === 'AbortError';
          const category = isAbort ? 'TIMEOUT' : 'NETWORK';
          const err: AdapterError = isAbort
            ? { ok: false, category, retryable: true, message: `Deadline ${deadline}ms exceeded`, recoverableBy: ['retry'] }
            : { ok: false, category, retryable: true, message: e instanceof Error ? e.message : String(e), recoverableBy: ['retry'] };
          if (attempt >= this.maxRetries) return err;
          await this.sleep(this.withJitter(backoffMs));
          backoffMs = Math.min(backoffMs * 2, 30000);
          attempt++;
        }
      }
    } finally {
      clearTimeout(deadlineTimer);
      this.inFlight.delete(sessionId);
    }
  }

  async stream(req: SendRequest, onChunk: (chunk: StreamChunk) => void): Promise<SendResult | AdapterError> {
    const start = Date.now();
    const invalid = this.validate(req);
    if (invalid) return invalid;
    const sessionId = req.sessionId || `sess_api_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    if (this.allowDeterministic && this.isDeterministicModel(req.model)) {
      onChunk({ kind: 'text-delta', text: `API adapter contract response for ${req.model}`, seq: 0 });
      onChunk({ kind: 'done', seq: 1 });
      return {
        ok: true, sessionId,
        content: `API adapter contract response for ${req.model}`,
        finishReason: 'complete',
        usage: this.estimateUsage(req.contextPack, 100, Date.now() - start, sessionId)
      };
    }

    const url = this.config.shape === 'responses'
      ? `${this.config.baseUrl}/responses`
      : `${this.config.baseUrl}/chat/completions`;
    const body = this.buildBody(req, true);
    const headers = this.buildHeaders();

    const flight: InFlight = { controller: new AbortController(), cancelled: false };
    this.inFlight.set(sessionId, flight);
    const deadlineTimer = setTimeout(() => flight.controller.abort(), req.deadlineMs ?? 60000);

    // 06 §8.3 — malformed mid-stream JSON: one retry, then escalate INVALID_REQUEST.
    try {
      for (let pass = 0; pass < 2; pass++) {
        try {
          const res = await this.fetchImpl(url, { method: 'POST', headers, body, signal: flight.controller.signal });
          if (res.status < 200 || res.status >= 300) {
            const classified = this.classifyStatus(res);
            return classified;
          }
          const parsed = await this.consumeSse(res, onChunk, flight);
          if (parsed.malformed) {
            if (pass === 0) continue; // one retry
            return { ok: false, category: 'INVALID_REQUEST', retryable: false, message: 'Malformed mid-stream JSON after one retry', recoverableBy: ['repair-output', 'user-action'] };
          }
          if (flight.cancelled) {
            return { ok: false, category: 'CANCELLED', retryable: false, message: 'Cancelled by kernel', recoverableBy: ['none'] };
          }
          const usage: UsageReport = parsed.usage
            ? { ...parsed.usage, currency: 'tokens-only', durationMs: Date.now() - start }
            : { currency: 'unknown', durationMs: Date.now() - start };
          this.lastUsage.set(sessionId, usage);
          onChunk({ kind: 'done', seq: parsed.seq });
          return { ok: true, sessionId, content: parsed.content, finishReason: 'complete', usage };
        } catch (e: unknown) {
          if (flight.cancelled) {
            return { ok: false, category: 'CANCELLED', retryable: false, message: 'Cancelled by kernel', recoverableBy: ['none'] };
          }
          const isAbort = e instanceof Error && e.name === 'AbortError';
          return isAbort
            ? { ok: false, category: 'TIMEOUT', retryable: true, message: 'Deadline exceeded', recoverableBy: ['retry'] }
            : { ok: false, category: 'NETWORK', retryable: true, message: e instanceof Error ? e.message : String(e), recoverableBy: ['retry'] };
        }
      }
      return { ok: false, category: 'UNKNOWN', retryable: false, message: 'Unreachable', recoverableBy: ['user-action'] };
    } finally {
      clearTimeout(deadlineTimer);
      this.inFlight.delete(sessionId);
    }
  }

  async cancel(sessionId: SessionId): Promise<CancelOutcome> {
    const flight = this.inFlight.get(sessionId);
    if (!flight) return { cancelled: true, semantics: 'clean' };
    flight.cancelled = true;
    flight.controller.abort();
    return { cancelled: true, semantics: 'clean' };
  }

  async usage(sessionId: SessionId): Promise<UsageReport> {
    return this.lastUsage.get(sessionId) || { currency: 'tokens-only', durationMs: 0 };
  }

  // ------------------------------------------------------------------ internals

  private validate(req: SendRequest): AdapterError | null {
    if (!req.contextPack) {
      return { ok: false, category: 'INVALID_REQUEST', retryable: false, message: 'Empty contextPack', recoverableBy: ['repair-output', 'user-action'] };
    }
    if (req.contextPack.length > 200000) {
      return { ok: false, category: 'CONTEXT_OVERFLOW', retryable: false, message: 'Context too large', recoverableBy: ['compact-context'] };
    }
    return null;
  }

  private buildBody(req: SendRequest, stream = false): string {
    if (this.config.shape === 'responses') {
      return JSON.stringify({
        model: req.model,
        input: req.contextPack,
        ...(req.maxOutputTokens !== undefined ? { max_output_tokens: req.maxOutputTokens } : {}),
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        stream
      });
    }
    return JSON.stringify({
      model: req.model,
      messages: [
        { role: 'system', content: req.systemRole || 'You are a teammate in a Team-A room.' },
        { role: 'user', content: req.contextPack }
      ],
      max_tokens: req.maxOutputTokens ?? 4096, // 06 §4 default
      temperature: req.temperature ?? 0.7,    // 06 §4 default
      stream
    });
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.config.auth) {
      if (this.config.auth.type === 'bearer') headers['Authorization'] = `Bearer ${this.config.auth.token}`;
      else headers[this.config.auth.name] = this.config.auth.value;
    }
    return headers;
  }

  private async mapSuccess(res: HttpResponseLike, req: SendRequest, sessionId: SessionId, start: number): Promise<SendResult | AdapterError> {
    let json: any;
    try {
      json = await res.json();
    } catch {
      return { ok: false, category: 'INVALID_REQUEST', retryable: false, message: 'Malformed JSON body', recoverableBy: ['repair-output', 'user-action'] };
    }
    const durationMs = Date.now() - start;
    let content = '';
    let finishReason: SendResult['finishReason'] = 'complete';
    if (this.config.shape === 'responses') {
      content = typeof json?.output_text === 'string' ? json.output_text : this.extractResponsesOutput(json);
    } else {
      content = json?.choices?.[0]?.message?.content ?? '';
      if (json?.choices?.[0]?.finish_reason === 'length') finishReason = 'max-output';
    }
    // 06 §8.4 — usage honesty: missing price → tokens-only; no usage at all → unknown. Never invent costs.
    let usage: UsageReport;
    const u = json?.usage;
    if (u && (u.prompt_tokens !== undefined || u.input_tokens !== undefined)) {
      const promptTokens = u.prompt_tokens ?? u.input_tokens ?? 0;
      const outputTokens = u.completion_tokens ?? u.output_tokens ?? 0;
      usage = {
        promptTokens, outputTokens,
        totalTokens: u.total_tokens ?? promptTokens + outputTokens,
        currency: 'tokens-only', durationMs
      };
    } else {
      usage = { currency: 'unknown', durationMs };
    }
    this.lastUsage.set(sessionId, usage);
    return { ok: true, sessionId, content, finishReason, usage };
  }

  private extractResponsesOutput(json: any): string {
    if (!Array.isArray(json?.output)) return '';
    const parts: string[] = [];
    for (const item of json.output) {
      if (item?.type === 'message' && Array.isArray(item.content)) {
        for (const c of item.content) {
          if (typeof c?.text === 'string') parts.push(c.text);
        }
      }
    }
    return parts.join('');
  }

  private async consumeSse(
    res: HttpResponseLike,
    onChunk: (c: StreamChunk) => void,
    flight: InFlight
  ): Promise<{ content: string; seq: number; malformed: boolean; usage: { promptTokens?: number; outputTokens?: number; totalTokens?: number } | null }> {
    let content = '';
    let seq = 0;
    let malformed = false;
    let usage: { promptTokens?: number; outputTokens?: number; totalTokens?: number } | null = null;
    if (!res.body) return { content, seq, malformed: true, usage };
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const part of res.body) {
      if (flight.cancelled) break;
      buffer += decoder.decode(part, { stream: true });
      let newlineIdx: number;
      while ((newlineIdx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newlineIdx).trim();
        buffer = buffer.slice(newlineIdx + 1);
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const chunkJson = JSON.parse(payload);
          const delta = chunkJson?.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            content += delta;
            onChunk({ kind: 'text-delta', text: delta, seq: seq++ });
          }
          if (chunkJson?.usage) {
            usage = {
              promptTokens: chunkJson.usage.prompt_tokens,
              outputTokens: chunkJson.usage.completion_tokens,
              totalTokens: chunkJson.usage.total_tokens
            };
          }
        } catch {
          malformed = true;
          break;
        }
      }
      if (malformed) break;
    }
    return { content, seq, malformed, usage };
  }

  /** 06 §5 — provider signal → category normalization. */
  private classifyStatus(res: HttpResponseLike): AdapterError {
    const retryAfterHeader = res.headers.get('retry-after');
    const retryAfterMs = retryAfterHeader ? Math.max(0, Number(retryAfterHeader) * 1000) || 0 : undefined;
    const message = `HTTP ${res.status}`;
    switch (res.status) {
      case 401:
      case 403:
        return { ok: false, category: 'AUTH', retryable: false, message, recoverableBy: ['user-action'] };
      case 429:
        return { ok: false, category: 'RATE_LIMIT', retryable: true, retryAfterMs, message, recoverableBy: ['backoff'] };
      case 402:
        return { ok: false, category: 'QUOTA', retryable: false, message, recoverableBy: ['fallback', 'user-action'] };
      case 400:
        return { ok: false, category: 'INVALID_REQUEST', retryable: false, message, recoverableBy: ['repair-output', 'user-action'] };
      case 404:
      case 503:
        return { ok: false, category: 'MODEL_UNAVAILABLE', retryable: true, message, recoverableBy: ['retry', 'fallback'] };
      case 504:
        return { ok: false, category: 'TIMEOUT', retryable: true, message, recoverableBy: ['retry'] };
      default:
        if (res.status >= 500) {
          return { ok: false, category: 'TOOL_FAILURE', retryable: true, message, recoverableBy: ['restart-session', 'retry'] };
        }
        return { ok: false, category: 'UNKNOWN', retryable: false, message, recoverableBy: ['user-action'] };
    }
  }

  private isRetriable(err: AdapterError): boolean {
    // 06 §5 — QUOTA/AUTH never auto-retry; INVALID_REQUEST/UNKNOWN never retry.
    return err.category === 'TIMEOUT' || err.category === 'NETWORK' ||
      err.category === 'RATE_LIMIT' || err.category === 'MODEL_UNAVAILABLE' ||
      err.category === 'TOOL_FAILURE';
  }

  private withJitter(ms: number): number {
    return ms + Math.floor(Math.random() * 250);
  }

  private isDeterministicModel(model: ModelId): boolean {
    return model.includes('m1') || model.includes('test') || model.includes('fake');
  }

  private estimateUsage(contextPack: string, outputTokens: number, durationMs: number, sessionId: SessionId): UsageReport {
    const usage: UsageReport = {
      promptTokens: Math.ceil(contextPack.length / 4),
      outputTokens,
      totalTokens: Math.ceil(contextPack.length / 4) + outputTokens,
      currency: 'tokens-only',
      durationMs
    };
    this.lastUsage.set(sessionId, usage);
    return usage;
  }
}
