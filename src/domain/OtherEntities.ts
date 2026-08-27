import { Entity } from './BasicEntities';

export interface Session extends Entity {
  id: `sess_${string}`;
  room_id?: `room_${string}`;
  started_at?: string;
  ended_at?: string;
  end_reason?: string;
  record?: any;
}

export type LeaseState = 'active' | 'released' | 'stale' | 'conflict';
// 11 §7.5 kind enum is `git-worktree | snapshot`; 'git' kept as legacy alias used by existing engine code.
export type WorkspaceStrategy = 'git' | 'git-worktree' | 'snapshot';

export interface WorkspaceLease extends Entity {
  id: `lease_${string}`;
  state: LeaseState;
  path: string;
  strategy: WorkspaceStrategy;
  expectedPaths: string[];
  task_id?: string;
  holder?: string;
  created_at?: string;
  // 11 §7.5 — null in snapshot mode.
  branch?: string | null;
  baseline_commit?: string | null;
  acquired_at?: string;
  released_at?: string | null;
}

export type DecisionState = 'proposed' | 'accepted' | 'rejected' | 'superseded';
export interface Decision extends Entity {
  id: `dec_${string}`;
  state: DecisionState;
  title?: string;
  reason?: string;
  participants?: string[];
  policy?: string;
  /** 11 §7.2 spec name for `policy` (07 §11 values). */
  policy_used?: string;
  votes?: any[];
  created_at?: string;
  related_tasks?: string[];
  related_events?: string[];
  /** 11 §7.2 spec names. */
  related_task_ids?: string[];
  related_event_ids?: string[];
  user_override?: string | null;
  supersedes?: string | null;
}

export type ContractState = 'proposed' | 'frozen' | 'superseded';
export interface Contract extends Entity {
  id: `contract_${string}`;
  state: ContractState;
  title?: string;
  participants?: string[];
  spec?: any;
  frozen_at?: string;
  frozen_by_event?: string;
  supersedes?: string | null;
  created_at?: string;
}

export type BackupState = 'valid' | 'corrupt' | 'restored' | 'superseded';
export interface Backup extends Entity {
  id: `bk_${string}`;
  state: BackupState;
  reason?: string;
  scope?: string;
  /** 11 §7.9 — optional human label. */
  label?: string;
  checksum?: string;
  verified?: boolean;
  size_bytes?: number;
  files?: string[];
  created_at?: string;
  restored_at?: string | null;
}

export type FindingState = 'open' | 'acknowledged' | 'fixed' | 'dismissed-with-reason';
export type FindingSeverity = 'critical' | 'major' | 'minor' | 'suggestion';
export interface ReviewFinding extends Entity {
  id: `find_${string}`;
  task_id?: string;
  severity: FindingSeverity;
  state: FindingState;
  title?: string;
  description?: string;
  record?: any;
  // 11 §7.3 — spec fields. file/line_*/diff_hunk_ref/resolved_by_event nullable
  // (architectural findings); summary/detail are the spec names for title/description.
  reviewer_id?: string;
  category?: string;
  file?: string | null;
  line_start?: number | null;
  line_end?: number | null;
  diff_hunk_ref?: string | null;
  summary?: string;
  detail?: string;
  suggested_fix?: string;
  resolved_by_event?: string | null;
  created_at?: string;
}

export interface Checkpoint extends Entity {
  id: `ckpt_${string}`;
  task_id?: string;
  reason?: string;
  git_branch?: string;
  git_commit?: string;
  /** 11 §7.4 — null in snapshot mode; flattened git_branch/git_commit kept as legacy. */
  git?: { branch: string; commit: string } | null;
  state_snapshot_ref?: string;
  restorable?: boolean;
  record?: any;
  created_at?: string;
}

export type Provenance = 'system' | 'user' | 'teammate' | 'project' | 'external';

export interface Event extends Entity {
  id: `evt_${string}`;
  type: string;
  event_type?: string;
  payload: any;
  provenance: Provenance;
  timestamp?: string;
  actor?: any;
  room_id?: string;
  session_id?: string;
  task_id?: string;
  correlation_id?: string;
  causation_id?: string;
  operation_id?: string;
}

export interface ResumePack extends Entity {
  id: `rp_${string}`;
  teammate_id?: string;
  task_id?: string;
  reason?: 'model-replacement' | 'session-resume' | 'context-overflow';
  goal?: string;
  completed_work?: any[];
  current_task?: any;
  decisions?: string[];
  blockers?: any[];
  files?: string[];
  tests?: any;
  next_action?: string;
  source_event_ids?: string[];
  generated_at?: string;
  record?: any;
}

export interface Artifact extends Entity {
  id: `artifact_${string}`;
  task_id?: string;
  type?: string;
  diff?: string;
  test_output?: string;
  status?: 'partial' | 'complete' | 'cancelled';
}

/**
 * 11 §7.7 — Capability Profile record (per-model capability/limits snapshot).
 * Distinct from BasicEntities.CapabilityProfile, which is a named profile label
 * on a Teammate. Level/provenance enums per FR-004; unknown numeric limits are
 * omitted, never guessed (05 §3).
 */
export type CapabilityLevelRecord = 'supported' | 'unsupported' | 'partial' | 'unknown';
export type CapabilityProvenanceRecord = 'declared' | 'detected' | 'tested' | 'unknown';
export interface ModelCapabilityRecord extends Entity {
  teammate_id: string;
  model: string;
  capabilities: {
    text: { level: CapabilityLevelRecord; provenance: CapabilityProvenanceRecord };
    vision: { level: CapabilityLevelRecord; provenance: CapabilityProvenanceRecord };
    tool_calling: { level: CapabilityLevelRecord; provenance: CapabilityProvenanceRecord };
    structured_output: { level: CapabilityLevelRecord; provenance: CapabilityProvenanceRecord };
    shell: { level: CapabilityLevelRecord; provenance: CapabilityProvenanceRecord };
    editing: { level: CapabilityLevelRecord; provenance: CapabilityProvenanceRecord };
    streaming: { level: CapabilityLevelRecord; provenance: CapabilityProvenanceRecord };
    session_resume: { level: CapabilityLevelRecord; provenance: CapabilityProvenanceRecord };
  };
  limits?: {
    context_window_tokens?: number;
    max_output_tokens?: number;
    rate_limit?: { requests_per_minute?: number; provenance?: CapabilityProvenanceRecord };
  };
  verified_at?: string;
}
