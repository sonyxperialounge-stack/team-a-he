import { 
  TeamAAdapter, AdapterInfo, HealthStatus, ModelId, CapabilityReport, 
  SessionId, SendRequest, SendResult, AdapterError, StreamChunk, CancelOutcome, UsageReport, TeamAErrorCategory
} from './TeamAAdapter';

// FakeAdapter Configuration allows tests to mock exact behaviors
export interface FakeAdapterConfig {
  healthState: HealthStatus['state'];
  nextError?: TeamAErrorCategory;
  nextDelayMs?: number;
  cancellationSemantics?: "clean" | "partial-kept" | "process-killed";
  shouldCancelSuccessfully?: boolean;
}

export class FakeAdapter implements TeamAAdapter {
  private config: FakeAdapterConfig;
  private activeSessions = new Map<SessionId, { model: ModelId, cancelled: boolean }>();

  constructor(config?: Partial<FakeAdapterConfig>) {
    this.config = {
      healthState: 'READY',
      shouldCancelSuccessfully: true,
      cancellationSemantics: 'clean',
      ...config
    };
  }

  setConfig(config: Partial<FakeAdapterConfig>) {
    this.config = { ...this.config, ...config };
  }

  identify(): AdapterInfo {
    return {
      adapterId: 'fake-adapter',
      adapterVersion: '1.0.0',
      compatibilityState: 'verified'
    };
  }

  async healthCheck(): Promise<HealthStatus> {
    return {
      state: this.config.healthState,
      checkedAt: new Date().toISOString(),
      consecutiveFailures: this.config.healthState !== 'READY' ? 1 : 0
    };
  }

  async listModels(): Promise<ModelId[]> {
    return ['fake-model-1', 'fake-model-2'];
  }

  async capabilities(model: ModelId): Promise<CapabilityReport> {
    return {
      text: 'supported',
      vision: 'unsupported',
      toolCalling: 'supported',
      structuredOutput: 'supported',
      shell: 'unsupported',
      editing: 'unsupported',
      streaming: 'supported',
      sessionResume: 'supported',
      provenance: {
        text: 'declared',
        toolCalling: 'declared',
        structuredOutput: 'declared',
        streaming: 'declared',
        sessionResume: 'declared'
      }
    };
  }

  async startSession(opts: { teammateId: string; model: ModelId }): Promise<SessionId> {
    const id = `sess_fake_${Date.now()}`;
    this.activeSessions.set(id, { model: opts.model, cancelled: false });
    return id;
  }

  async close(sessionId: SessionId): Promise<void> {
    this.activeSessions.delete(sessionId);
  }

  async send(req: SendRequest): Promise<SendResult | AdapterError> {
    if (this.config.nextDelayMs) {
      await new Promise(r => setTimeout(r, this.config.nextDelayMs));
    }

    if (this.config.nextError) {
      const err = this.generateError(this.config.nextError);
      this.config.nextError = undefined; // consume error
      return err;
    }

    const sessionId = req.sessionId || `sess_fake_adhoc`;
    const session = this.activeSessions.get(sessionId);
    
    if (session && session.cancelled) {
      return this.generateError('CANCELLED');
    }

    return {
      ok: true,
      sessionId,
      content: `Fake response for context length: ${req.contextPack.length}`,
      finishReason: 'complete',
      usage: {
        promptTokens: 10,
        outputTokens: 20,
        totalTokens: 30,
        currency: 'tokens-only',
        durationMs: this.config.nextDelayMs || 50
      }
    };
  }

  async stream(req: SendRequest, onChunk: (chunk: StreamChunk) => void): Promise<SendResult | AdapterError> {
    if (this.config.nextError) {
      const err = this.generateError(this.config.nextError);
      this.config.nextError = undefined; // consume error — must mirror send()'s consumption
      return err;
    }

    onChunk({ kind: 'text-delta', seq: 1, text: 'Fake ' });
    onChunk({ kind: 'text-delta', seq: 2, text: 'stream ' });
    onChunk({ kind: 'done', seq: 3 });

    return this.send(req);
  }

  async cancel(sessionId: SessionId): Promise<CancelOutcome> {
    const session = this.activeSessions.get(sessionId);
    if (session) {
      session.cancelled = true;
    }

    return {
      cancelled: !!this.config.shouldCancelSuccessfully,
      semantics: this.config.cancellationSemantics || 'clean',
      partialContent: this.config.cancellationSemantics === 'partial-kept' ? 'partial fake output' : undefined
    };
  }

  async usage(sessionId: SessionId): Promise<UsageReport> {
    return {
      currency: 'unknown',
      durationMs: 0
    };
  }

  private generateError(category: TeamAErrorCategory): AdapterError {
    const retryable = ['RATE_LIMIT', 'TIMEOUT', 'NETWORK', 'MODEL_UNAVAILABLE', 'PROCESS_CRASH', 'TOOL_FAILURE'].includes(category);
    
    return {
      ok: false,
      category,
      retryable,
      message: `Simulated ${category} error`,
      recoverableBy: retryable ? ['retry'] : ['user-action']
    };
  }
}
