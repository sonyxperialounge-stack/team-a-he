# Team-A HIGH-END: System Architecture

Team-A HIGH-END is a multi-agent coding framework with an absolute focus on system safety, deterministic orchestration, and isolated concurrency. Spec rev 2.0.1; this document mirrors `../02-SYSTEM-ARCHITECTURE.md` and the actual `src/` layout (36 files, 36 suites / 173 tests green).

## 1. Core Principles
- **Safety over speed:** all system actions (commands, writes, file operations) route through the `PolicyEngine` with deny-by-default for high-risk operations; no gate ever auto-approves (non-negotiable #16).
- **Domain independence:** `src/domain/` is pure business logic (entities, state machines) with zero dependencies on Git, the file system, or AI providers.
- **Unified adapter contract:** external runtimes (OpenCode, generic CLI processes, HTTP APIs) communicate only through the normalized `TeamAAdapter` interface (06). Core imports never the providers — adapters never mutate domain state, merge code, or read secrets directly.
- **Durable state:** important state lives in the event journal (SQLite WAL, event+projection in one transaction), never in a model context window (non-negotiable #6).

## 2. Layered architecture

```text
Human User
    │
    ▼
CLI / interfaces (src/cli)          ← never contains provider logic (main.ts → Wizard/Doctor/LockManager/ExportManager)
    │
    ▼
Engines / use-cases (src/engine)
    │
    ▼
Orchestration kernel
 ┌──────────────┬────────────────┬─────────────────┐
 │ RoomEngine   │ TaskEngine     │ PolicyEngine    │
 └──────┬───────┴────────┬───────┴────────┬────────┘
        │                │                │
        ▼                ▼                ▼
  Agent registry   ContextBuilder   WorkspaceManager
  (domain)         (shared brain)   (git/snapshot)
        └────────────────┼────────────────┘
                         ▼
                  Adapter boundary (src/adapters)
            ┌────────────┼──────────────┐
            ▼            ▼              ▼
        OpenCode    CLI process     HTTP/API
                         ▲
                         │
              Persistence (Database WAL + EventJournal + LockManager + Export)
```

## 3. Module layout (actual `src/`, 36 files)

```
src/
├── index.ts                     Barrel entrypoint; exports VERSION, SPEC_REV ('2.0.1')
├── adapters/
│   ├── TeamAAdapter.ts          06 §2/§3 contract types + interface (exact)
│   ├── FakeAdapter.ts           Deterministic 13-scenario fake (06 §11)
│   ├── CLIAdapter.ts            06 §7 CliProcessConfig transport: real spawn, cancel, stream, config-gated deterministic
│   ├── APIAdapter.ts            06 §8 HTTP transport: injected fetch, §5 error map, SSE, gated deterministic
│   ├── OpenCodeAdapter.ts       06 §9 — delegates to CLI transport ('opencode run')
│   └── Contract.ts              Adapter contract helpers
├── bootstrap/
│   └── Environment.ts           Real fs/OS/Git/RAM detection, idempotent init
├── cli/
│   ├── main.ts                  Binary entrypoint (bin: team-a) — init/doctor/export/version/help, lock-aware
│   ├── Wizard.ts                Setup wizard, real validation (12 §6), persists team.json
│   └── Doctor.ts                20-field health report, real fs/DB/crypto checks (12 §7)
├── domain/
│   ├── BasicEntities.ts         Entity base (schema_version: string "1.0.0" per 11 §7), Project/Team/Teammate/Room
│   ├── OtherEntities.ts         11 §7 records: Decision, Contract, Backup, ReviewFinding, Checkpoint, WorkspaceLease, ResumePack, ModelCapabilityRecord
│   ├── Contract.ts              State machine proposed→frozen→superseded per 03 §7 (FR-036)
│   ├── Task.ts                  Task entity + contract_ref (07 §11)
│   ├── TaskStateMachine.ts      14-state machine (03 §2)
│   ├── Permissions.ts           11 permission classes, 3 profiles (10 §2–§3)
│   └── Serialization.ts         Unknown-field quarantine + string schema_version (11 §9, F-010 fix)
├── engine/
│   ├── RoomEngine.ts            8-step mention (04 §5, 19 §8 canonical), speaker scoring (+3/-2)
│   ├── TaskEngine.ts            DAG, DFS deadlock, P0>P1 scheduling, handoff + contract-first gate (07 §11)
│   ├── ContextBuilder.ts        Pack contract (6 sections), 24k budget, overflow recovery
│   ├── ReviewPipeline.ts        Merge gates: critical/major findings block
│   ├── RecoveryManager.ts       Interrupted-task reconciliation + real backup/restore (14 §9) + backup-first migration (11 §8)
│   └── workspace/
│       ├── WorkspaceManager.ts  Lease management, preflight via Environment.detectGit
│       ├── GitStrategy.ts       Array-based git (spawnSync), worktrees, merge abort-clean, no shell strings
│       └── SnapshotStrategy.ts  Real fs copy/restore for non-Git mode
├── persistence/
│   ├── Database.ts              better-sqlite3 WAL, 16-table DDL (11 §8), backup-first migration
│   ├── EventJournal.ts          Event + projection in one transaction (02 §4)
│   ├── IdempotencyManager.ts    Dedup keys (11 §10)
│   └── LockManager.ts           Single-writer lock (19 §2): atomic wx, 15s heartbeat, 60s stale, SQLite BEGIN IMMEDIATE hold
├── export/
│   └── ExportManager.ts         Redacted export package per 15 §5 (manifest + sha256, events.hashes, partial/cancelled)
├── observability/
│   └── Metrics.ts               15 §3 counters/histograms, p95, wired to EventJournal
└── security/
    ├── PolicyEngine.ts          8-step evaluation (10 §4)
    ├── CommandGate.ts           First-token env + metachar/quote hardening (TH-05/07)
    ├── PathGate.ts              Realpath symlink mitigation (TH-08)
    └── SecretRedactor.ts        Known-value + 7 shape regex, ***REDACTED:<ref>*** (15 §4)
```

## 4. Threat mitigation summary (10-SECURITY)
- **TH-01 (unauthorized modification):** `ReviewPipeline` + `PolicyEngine` profiling.
- **TH-06/TH-07 (destructive commands, shell injection):** `CommandGate` first-token + metachar checks; adapters/GitStrategy enforce array-based args, `shell:false` (06 §7.1).
- **TH-08 (path traversal):** `PathGate` realpathExisting + junction/symlink test.
- **TH-12 (context poisoning / exfil):** provenance wrapping in `ContextBuilder`; `SecretRedactor` single pipeline for transcripts/logs/exports.
- **TH-13/TH-14 (dirty user files, concurrent writes):** `WorkspaceManager` leases + `LockManager` (file + SQLite), worktree isolation, snapshot fallback.
- **TH-25 (executable spoofing):** CLI adapter resolves absolute path + sha256, warns on PATH ambiguity.
- Full threat tests: `tests/security/Threats.test.ts`, `tests/engine/workspace/Threats.test.ts`, `tests/security/PathGateSymlink.test.ts`, `tests/adapters/RealAdapters.test.ts`, `tests/export/ExportManager.test.ts`.

## 5. Honesty notes (2026-08-27T15:00Z)
- Real adapters report `compatibilityState: 'assumed'` until 06 §12 live-certification legs run (F-008) — Windows leg PASS, Linux/endpoint NOT_RUN.
- All 40 FR + 18 NFR traceable via `IMPLEMENTATION-TRACEABILITY.md` — 0 `IMPLEMENTED_NOT_VERIFIED` after Wave1-5 (FR-007/031, FR-030, FR-036, FR-040 now verified). Only work-order gate REQ-020 (Tier-6 audit + render perf) remains `IMPLEMENTED_NOT_VERIFIED` per 10-GATE.
- Remaining open findings for next waves: F-011 (room render perf no renderer), F-018 (policy simplification), F-008 live-cert — see `RISK-REGISTER.md` and `.apex/FINDINGS.md`.
