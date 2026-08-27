import {
  TeamAAdapter, AdapterInfo, HealthStatus, ModelId, CapabilityReport,
  SessionId, SendRequest, SendResult, AdapterError, CancelOutcome, UsageReport, StreamChunk
} from './TeamAAdapter';
import { CLIAdapter, CliProcessConfig } from './CLIAdapter';

/**
 * 06 §9 — OpenCode is one adapter among equals. All CLI/session transport stays
 * inside this adapter package (reusing the generic cli-process transport); core
 * imports only TeamAAdapter. If OpenCode is uninstalled, health reports OFFLINE
 * and doctor lists it as absent — remaining adapters keep operating.
 */
const OPENCODE_DEFAULTS: Partial<CliProcessConfig> = {
  executable: 'opencode',
  argsTemplate: ['run', '--model', '{model}'],
  promptTransport: 'arg'
};

export class OpenCodeAdapter implements TeamAAdapter {
  private inner: CLIAdapter;

  constructor(config?: Partial<CliProcessConfig>) {
    this.inner = new CLIAdapter({ ...OPENCODE_DEFAULTS, ...(config || {}) });
  }

  identify(): AdapterInfo {
    return {
      adapterId: 'opencode',
      adapterVersion: '1.0.0',
      targetRuntime: 'opencode',
      // 06 §12 — certification checklist against a live opencode runtime not yet
      // recorded; 'assumed' is the honest state until then.
      compatibilityState: 'assumed'
    };
  }

  async healthCheck(): Promise<HealthStatus> {
    const health = await this.inner.healthCheck();
    if (health.state === 'OFFLINE') {
      return {
        ...health,
        detail: `opencode absent — doctor will report adapter absent (06 §9). ${health.detail || ''}`.trim()
      };
    }
    return { ...health, detail: `opencode: ${health.detail || 'resolved'}` };
  }

  async capabilities(_model: ModelId): Promise<CapabilityReport> {
    return {
      text: 'supported',
      vision: 'unsupported',
      toolCalling: 'supported',
      structuredOutput: 'partial',
      shell: 'supported',
      editing: 'supported',
      streaming: 'supported',
      sessionResume: 'partial',
      provenance: {
        text: 'declared', toolCalling: 'declared', structuredOutput: 'declared',
        shell: 'declared', editing: 'declared', streaming: 'declared', sessionResume: 'declared'
      }
    };
  }

  async startSession(opts: { teammateId: string; model: ModelId }): Promise<SessionId> {
    return `sess_opencode_${Date.now()}_${opts.teammateId}`;
  }

  async close(sessionId: SessionId): Promise<void> {
    await this.inner.close(sessionId);
  }

  async send(req: SendRequest): Promise<SendResult | AdapterError> {
    return this.inner.send(req);
  }

  async stream(req: SendRequest, onChunk: (chunk: StreamChunk) => void): Promise<SendResult | AdapterError> {
    return this.inner.stream(req, onChunk);
  }

  async cancel(sessionId: SessionId): Promise<CancelOutcome> {
    return this.inner.cancel(sessionId);
  }

  async usage(sessionId: SessionId): Promise<UsageReport> {
    return this.inner.usage(sessionId);
  }
}
