export type AdapterId = string;
export type ModelId = string;
export type SessionId = string;

export type CapabilityLevel = "supported" | "unsupported" | "partial" | "unknown";
export type CapabilityProvenance = "declared" | "detected" | "tested" | "unknown";

export interface CapabilityReport {
  text: CapabilityLevel;
  vision: CapabilityLevel;
  toolCalling: CapabilityLevel;
  structuredOutput: CapabilityLevel;
  shell: CapabilityLevel;
  editing: CapabilityLevel;
  streaming: CapabilityLevel;
  sessionResume: CapabilityLevel;
  contextWindowTokens?: number;
  maxOutputTokens?: number;
  rateLimit?: { requestsPerMinute?: number; tokensPerMinute?: number };
  provenance: Record<string, CapabilityProvenance>;
}

export type SessionSemantics =
  | "stateless"
  | "local-context-only"
  | "resumable-session"
  | "native-conversation-id";

export interface AdapterInfo {
  adapterId: AdapterId;
  adapterVersion: string;
  targetRuntime?: string;
  compatibilityState: "verified" | "assumed" | "known-broken";
}

export interface HealthStatus {
  state: "READY" | "BUSY" | "DEGRADED" | "QUOTA_LIMITED"
       | "AUTH_FAILED" | "OFFLINE" | "DISABLED" | "UNKNOWN";
  detail?: string;
  checkedAt: string;
  consecutiveFailures: number;
}

export interface SendRequest {
  sessionId?: SessionId;
  model: ModelId;
  contextPack: string;
  systemRole?: string;
  maxOutputTokens?: number;
  temperature?: number;
  stream: boolean;
  deadlineMs?: number;
  metadata?: Record<string, unknown>;
}

export interface UsageReport {
  promptTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  estimatedCostUsd?: number;
  currency: "USD" | "tokens-only" | "unknown";
  durationMs: number;
}

export interface SendResult {
  ok: true;
  sessionId: SessionId;
  content: string;
  finishReason: "complete" | "max-output" | "cancelled" | "provider-truncated";
  usage: UsageReport;
  rawRef?: string;
}

export type TeamAErrorCategory =
  | "AUTH" | "RATE_LIMIT" | "QUOTA" | "TIMEOUT" | "NETWORK"
  | "CONTEXT_OVERFLOW" | "INVALID_REQUEST" | "MODEL_UNAVAILABLE"
  | "TOOL_FAILURE" | "PROCESS_CRASH" | "CANCELLED" | "UNKNOWN";

export interface AdapterError {
  ok: false;
  category: TeamAErrorCategory;
  retryable: boolean;
  retryAfterMs?: number;
  providerCode?: string;
  message: string;
  recoverableBy: Array<
    | "retry" | "backoff" | "compact-context" | "repair-output"
    | "restart-session" | "fallback" | "user-action" | "none"
  >;
}

export interface StreamChunk {
  kind: "text-delta" | "tool-call" | "status" | "done";
  text?: string;
  seq: number;
}

export interface CancelOutcome {
  cancelled: boolean;
  partialContent?: string;
  semantics: "clean" | "partial-kept" | "process-killed";
}

export interface TeamAAdapter {
  identify(): AdapterInfo;
  healthCheck(): Promise<HealthStatus>;
  listModels?(): Promise<ModelId[]>;
  capabilities(model: ModelId): Promise<CapabilityReport>;
  startSession(opts: { teammateId: string; model: ModelId }): Promise<SessionId>;
  resumeSession?(sessionId: SessionId): Promise<boolean>;
  close(sessionId: SessionId): Promise<void>;
  send(req: SendRequest): Promise<SendResult | AdapterError>;
  stream?(req: SendRequest, onChunk: (chunk: StreamChunk) => void): Promise<SendResult | AdapterError>;
  cancel(sessionId: SessionId): Promise<CancelOutcome>;
  usage(sessionId: SessionId): Promise<UsageReport>;
}
