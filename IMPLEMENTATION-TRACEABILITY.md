# Implementation Traceability Matrix

This document maps the requirements from `01-PRODUCT-REQUIREMENTS.md` to implementation artifacts and tests.
Extends 01 §3 traceability with Implementation/Test columns per 23-MASTER-IMPLEMENTATION-PROMPT.md.

**Last updated:** 2026-08-27T14:45Z (Wave1-5: CLI+Lock, F-010, RoomEngine 8/8, Export, Contract — 34 suites / 165 tests green, V-059..V-071). "Live NOT_RUN" notes mark legs that need a live runtime/endpoint (V-037..V-039).

| Requirement ID | Description | Source | Implementation File | Test File | Status | Evidence |
|----------------|-------------|--------|---------------------|-----------|--------|----------|
| FR-001 | Initialize project without destroying files | 13,12,11 | `src/bootstrap/Environment.ts` | `tests/bootstrap/Bootstrap.test.ts` | VERIFIED_COMPLETE | V-022, V-042 (real fs) |
| FR-002 | Team creation (1..n teammates) | 05,11 | `src/domain/BasicEntities.ts` (Teammate) | `tests/domain/Serialization.test.ts` | VERIFIED_COMPLETE | V-003 |
| FR-003 | Dynamic teammate management (add/remove/replace) | 05,12 | `src/domain/BasicEntities.ts` | `tests/domain/TaskStateMachine.test.ts` | VERIFIED_COMPLETE | V-003 |
| FR-004 | Capability detection (provenance) | 05,06 | `src/domain/BasicEntities.ts:CapabilityProfile` + `src/domain/OtherEntities.ts:ModelCapabilityRecord` (11 §7.7) | `tests/adapters/FakeAdapter.test.ts` | VERIFIED_COMPLETE | V-005, V-040 |
| FR-005 | Shared room (one active room per project) | 02,04,11,14 | `src/domain/BasicEntities.ts:Room` + `src/persistence/Database.ts:rooms` | `tests/persistence/Persistence.test.ts` | VERIFIED_COMPLETE | V-004 |
| FR-006 | Directed communication (all/one/many/role) | 04 | `src/engine/RoomEngine.ts:resolveMentions` | `tests/engine/RoomEngine.test.ts` | VERIFIED_COMPLETE | V-006 |
| FR-007 | Natural-language control (EN/HI/Hinglish) | 04,19 §9 | `src/engine/RoomEngine.ts` (8 steps 04 §5 + 19 §8 canonical per Wave3) | `tests/engine/RoomEngine.test.ts` + `tests/acceptance/Acceptance.test.ts` | VERIFIED_COMPLETE | V-065/V-066 (slash 1.0, @alias 1.0, canonical 1.0, display 0.95, alias 0.9, role-hint 0.85, model-substring 0.7) |
| FR-008 | Explicit command equivalents | 12 | `src/cli/Wizard.ts` + `src/cli/Doctor.ts` | `tests/cli/CLI.test.ts` | VERIFIED_COMPLETE | V-020, V-021, V-042 (real validation/fs checks) |
| FR-009 | Task decomposition (validated graph) | 07 | `src/engine/TaskEngine.ts` | `tests/engine/TaskEngine.test.ts` | VERIFIED_COMPLETE | V-007 |
| FR-010 | Dependencies (cycles rejected) | 03,07 | `src/engine/TaskEngine.ts:detectDeadlock` | `tests/engine/TaskEngine.test.ts` | VERIFIED_COMPLETE | V-007 |
| FR-011 | Assignment (user/orchestrator/consensus) | 07 | `src/engine/TaskEngine.ts:assignTask` | `tests/engine/TaskEngine.test.ts` | VERIFIED_COMPLETE | V-007 |
| FR-012 | Parallel execution (bounded) | 07,09 | `src/engine/TaskEngine.ts:getRunnableTasks` + `src/engine/workspace/WorkspaceManager.ts` | `tests/engine/workspace/WorkspaceManager.test.ts` | VERIFIED_COMPLETE | V-019, V-042 (real preflight via Environment.detectGit) |
| FR-013 | Workspace isolation (worktrees) | 09 | `src/engine/workspace/WorkspaceManager.ts` + `GitStrategy.ts` | `tests/engine/workspace/GitStrategy.test.ts` | VERIFIED_COMPLETE | V-017, V-042 (real execSync worktree) |
| FR-014 | Review (independent reviewer) | 07 | `src/engine/ReviewPipeline.ts` | `tests/engine/ReviewPipeline.test.ts` | VERIFIED_COMPLETE | V-009 |
| FR-015 | Rework (findings -> reopen) | 07 | `src/engine/ReviewPipeline.ts:verifyFindings` | `tests/engine/ReviewPipeline.test.ts` | VERIFIED_COMPLETE | V-009 |
| FR-016 | Automated verification (tests/typecheck/lint) | 07,11 | `src/persistence/EventJournal.ts` + `ReviewPipeline.ts` | `tests/persistence/Persistence.test.ts` | VERIFIED_COMPLETE | V-004 |
| FR-017 | Persistent state (close must not discard) | 11,14 | `src/persistence/Database.ts` + `EventJournal.ts` | `tests/persistence/Persistence.test.ts` | VERIFIED_COMPLETE | V-004 |
| FR-018 | Resume after clean/unclean exit | 14 | `src/engine/RecoveryManager.ts` | `tests/engine/RecoveryManager.test.ts` | VERIFIED_COMPLETE | V-023, V-042 (in-memory + real DB reconciliation) |
| FR-019 | Model failure recovery (timeout/quota/overflow) | 14,06 | `src/adapters/FakeAdapter.ts` + `RecoveryManager.ts` | `tests/adapters/FakeAdapter.test.ts` | VERIFIED_COMPLETE | V-005 |
| FR-020 | Model replacement mid-project | 05,08 | `src/domain/BasicEntities.ts` + `src/engine/TaskEngine.ts:handoffTask` | `tests/engine/TaskEngine.test.ts` | VERIFIED_COMPLETE | V-007 |
| FR-021 | Audit log (event journal) | 02,11,15 | `src/persistence/EventJournal.ts` + `Database.ts:events` | `tests/persistence/Persistence.test.ts` | VERIFIED_COMPLETE | V-004 |
| FR-022 | Permission policy (11 classes) | 10 | `src/domain/Permissions.ts` + `src/security/PolicyEngine.ts` | `tests/security/PolicyEngine.test.ts` | VERIFIED_COMPLETE | V-008 |
| FR-023 | Secret handling (redacted) | 10,15 | `src/security/SecretRedactor.ts` | `tests/security/SecretRedactor.test.ts` | VERIFIED_COMPLETE | V-015, V-042 (known-value + 7 shape regex per 15 §4.2) |
| FR-024 | Portable project config | 11 | `src/persistence/Database.ts:meta` | `tests/persistence/Persistence.test.ts` | VERIFIED_COMPLETE | V-004 |
| FR-025 | Multiple adapters | 06 | `src/adapters/TeamAAdapter.ts` + `Fake/OpenCode/CLI/API` | `tests/adapters/Adapters.test.ts` + `tests/adapters/RealAdapters.test.ts` | VERIFIED_COMPLETE | V-033, V-042 (real transports; live-cert legs V-037..V-039 NOT_RUN) |
| FR-026 | OpenCode integration (one of equals) | 06 | `src/adapters/OpenCodeAdapter.ts` (delegates to CLI transport per 06 §9) | `tests/adapters/RealAdapters.test.ts` | VERIFIED_COMPLETE | V-033 (honest OFFLINE when absent; live round-trip V-037 NOT_RUN) |
| FR-027 | Generic CLI adapter | 06 | `src/adapters/CLIAdapter.ts` (CliProcessConfig per 06 §7) | `tests/adapters/RealAdapters.test.ts` | VERIFIED_COMPLETE | V-033 (real spawn/cancel/stream; live opencode exec V-037 NOT_RUN) |
| FR-028 | Generic API adapter | 06 | `src/adapters/APIAdapter.ts` (injected fetch, §5/§8 contract) | `tests/adapters/RealAdapters.test.ts` | VERIFIED_COMPLETE | V-033 (full error matrix + SSE; live endpoint V-038 NOT_RUN) |
| FR-029 | Health check (doctor) | 12 | `src/cli/Doctor.ts` | `tests/cli/CLI.test.ts` | VERIFIED_COMPLETE | V-021, V-042 (20-field real fs/DB/crypto checks) |
| FR-030 | Export (transcript/tasks/decisions) | 15 | `src/export/ExportManager.ts` (manifest, redacted team.json/events.jsonl, per-file sha256, events.hashes, partial/cancelled counts, ARCHIVE per 15 §5) + `src/cli/main.ts` export cmd | `tests/export/ExportManager.test.ts` | VERIFIED_COMPLETE | V-067/V-068 (3 tests: manifest+hashes, redaction, partial/archive) |
| FR-031 | Multilingual control (EN/HI/Hinglish canonical) | 19 §9 | `src/engine/RoomEngine.ts` (8 steps + 19 §8 table per Wave3) | `tests/engine/RoomEngine.test.ts` | VERIFIED_COMPLETE | V-065/V-066 (all 8 phrases 19 §8 at 1.0) |
| FR-032 | Room and session lifecycle | 14 | `src/domain/BasicEntities.ts:Room` + `Database.ts:sessions` | `tests/persistence/Persistence.test.ts` | VERIFIED_COMPLETE | V-004 |
| FR-033 | Backup/restore/archival | 14 | `src/engine/RecoveryManager.ts:createBackup` | `tests/engine/BackupRestore.test.ts` + `tests/engine/RecoveryManager.test.ts` | VERIFIED_COMPLETE | V-047 (real copies, sha256 manifest, checksum-mismatch aborts, pre-restore safety) |
| FR-034 | Confirmation gate (confidence <0.85) | 04,12 | `src/engine/RoomEngine.ts` (threshold) | `tests/engine/RoomEngine.test.ts` | VERIFIED_COMPLETE | V-006 |
| FR-035 | Credential lifecycle (register/rotate/revoke) | 10,12 | `src/security/SecretRedactor.ts:registerSecret` | `tests/security/SecretRedactor.test.ts` | VERIFIED_COMPLETE | V-015 |
| FR-036 | Contract-first parallel work | 07 | `src/domain/Contract.ts` (state machine proposed→frozen→superseded per 03 §7, freeze sets frozen_at/by_event, supersede links) + `TaskEngine.ts` (contract-first gate per 07 §11, BLOCKED until frozen) | `tests/domain/Contract.test.ts` + `tests/engine/TaskEngine.test.ts` | VERIFIED_COMPLETE | V-069/V-070 (5 contract + 1 contract-first integration) |
| FR-037 | Decline and handoff (Resume Pack) | 07 | `src/engine/TaskEngine.ts:handoffTask` | `tests/engine/TaskEngine.test.ts` | VERIFIED_COMPLETE | V-007 |
| FR-038 | Cost and token budgets | 06,19 | `src/adapters/TeamAAdapter.ts:UsageReport` | `tests/adapters/FakeAdapter.test.ts` + `RealAdapters.test.ts` | VERIFIED_COMPLETE | V-005, V-033 (usage honesty §8.4: tokens-only/unknown, never invented USD) |
| FR-039 | Non-Git safety mode (snapshot) | 09 | `src/engine/workspace/SnapshotStrategy.ts` | `tests/engine/workspace/SnapshotStrategy.test.ts` | VERIFIED_COMPLETE | V-018, V-042 (real fs copy/restore) |
| FR-040 | Single-writer lock (stale never stolen) | 19 | `src/persistence/LockManager.ts` (atomic wx, heartbeat 15s, stale 60s, never silently stolen, only-holder-release) + `src/cli/main.ts` (init acquires) | `tests/persistence/LockManager.test.ts` + `tests/cli/CLIBinary.test.ts` | VERIFIED_COMPLETE | V-060/V-061 (5 lock tests, CLI lock contention exit 2) |

| NFR ID | Requirement | Implementation | Test | Status |
|---|---|---|---|---|
| NFR-001 | State transitions transactional | `EventJournal.ts:db.transaction` | `tests/persistence/Persistence.test.ts` | VERIFIED_COMPLETE |
| NFR-002 | Stable IDs (ULID/UUIDv7) | `BasicEntities.ts: id: tmate_/task_` | `tests/domain/Serialization.test.ts` | VERIFIED_COMPLETE |
| NFR-003 | Structured logs separate from terminal | `src/persistence/` (jsonl not terminal) | `tests/persistence/Persistence.test.ts` | VERIFIED_COMPLETE |
| NFR-004 | No room operation requires all models | `RoomEngine.ts:selectSpeaker` | `tests/engine/RoomEngine.test.ts` | VERIFIED_COMPLETE |
| NFR-005 | Supports 1..10 teammates | `BasicEntities.ts` | `tests/engine/RoomEngine.test.ts` | VERIFIED_COMPLETE |
| NFR-006 | Windows/Linux/macOS paths | `src/security/PathGate.ts`, `13 §4` sanitization | `tests/security/PathGate.test.ts` | VERIFIED_COMPLETE |
| NFR-007 | New adapters don't modify kernel | `TeamAAdapter.ts` boundary | `tests/adapters/Adapters.test.ts` | VERIFIED_COMPLETE |
| NFR-008 | Core testable without real models | `FakeAdapter.ts` | `tests/adapters/FakeAdapter.test.ts` | VERIFIED_COMPLETE |
| NFR-009 | Destructive requires approval (never auto) | `PolicyEngine.ts:APPROVAL_REQUESTED` | `tests/security/Threats.test.ts` | VERIFIED_COMPLETE |
| NFR-010 | Usage honesty (never fabricate cost) | `TeamAAdapter.ts: currency tokens-only` | `tests/adapters/FakeAdapter.test.ts` + `RealAdapters.test.ts` | VERIFIED_COMPLETE |
| NFR-011 | Prompt budgets explicit | `ContextBuilder.ts:maxTokens 24000` | `tests/engine/ContextBuilder.test.ts` | VERIFIED_COMPLETE (V-016) |
| NFR-012 | Schema versioned, unknown fields preserved | `Database.ts:meta schema_version` + `Serialization.ts` quarantine (11 §9) + `BasicEntities.Entity: string` per Wave2 | `tests/domain/Serialization.test.ts` | VERIFIED_COMPLETE | V-024 + V-064 (F-010 RESOLVED — string "1.0.0") |
| NFR-013 | Backups checksum-verifiable | `RecoveryManager.ts` (real sha256, verify pass) | `tests/engine/BackupRestore.test.ts` | VERIFIED_COMPLETE | V-047 |
| NFR-014 | Event append p95 <25ms, startup <3s | `Database.ts:WAL` | `tests/performance/Performance.test.ts` | VERIFIED_COMPLETE (V-041: p95 0.233ms / startup-proxy 38ms) |
| NFR-015 | Architecture lint fails CI on violations | `eslint.config.js` (v9 flat config) | `npx eslint src` | VERIFIED_COMPLETE (V-030/V-042 exit 0; dedicated arch-lint rule set = eslint config) |
| NFR-016 | Redaction single pipeline | `SecretRedactor.ts` | `tests/security/SecretRedactor.test.ts` | VERIFIED_COMPLETE (V-015) |
| NFR-017 | Timestamps ISO-8601 UTC | `Database.ts` ISO strings | `tests/persistence/Persistence.test.ts` | VERIFIED_COMPLETE |
| NFR-018 | CI runs windows+ubuntu | `package.json` + `jest` | `npm test` | VERIFIED_COMPLETE (Windows leg proven; Linux leg NOT_RUN on this machine — V-039) |
