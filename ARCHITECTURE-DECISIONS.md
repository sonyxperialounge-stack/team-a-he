# Architecture Decisions (ADRs)

Architecture Decision Records for Team-A HIGH-END v1.0.0 (spec rev 2.0.1).

## Frozen ADRs (accepted baseline per `../22-FROZEN-ADRS.md`)

Treat as accepted unless a written superseding ADR justifies deviation (README §7).

| ADR | Title | Status |
|-----|-------|--------|
| ADR-001 | Language / Runtime (TypeScript on Node) | ACCEPTED (frozen) |
| ADR-002 | SQLite driver and migrations (better-sqlite3, backup-first) | ACCEPTED (frozen) |
| ADR-003 | Bootstrap distribution | ACCEPTED (frozen) |
| ADR-004 | Event hash-chain | ACCEPTED (frozen) |
| ADR-005 | Default max_concurrent_agents | ACCEPTED (frozen) |
| ADR-006 | decisions/ and tasks/ committable default | ACCEPTED (frozen) |
| ADR-007 | Priority field default vs assignment default | ACCEPTED (frozen) |
| ADR-008 | PAUSED is a first-class task state | ACCEPTED (frozen) |
| ADR-009 | Clock and ID strategy | ACCEPTED (frozen) |
| ADR-010 | CI OS matrix (windows+ubuntu required, macos best-effort) | ACCEPTED (frozen) |

## Implementation decisions (session-level)

Full context/options/rationale for each lives in `.apex/DECISIONS.md` (DEC-001..DEC-006). Summary:

| ID | Decision | Date |
|----|----------|------|
| DEC-001 | SecretRedactor output format `***REDACTED:<ref>***` per 15 §4.1 (spec won over legacy test format) | session-1 |
| DEC-002 | GitStrategy simulates success only for `/mock/` unit-test paths; real `execSync` for real paths | session-1 |
| DEC-003 | Spec-required entity fields made optional at TS level for backward compatibility (superseded in scope by DEC-006) | session-1 |
| DEC-004 | ContextBuilder token estimate `length/4` (no tokenizer dependency) | session-1 |
| DEC-005 | Adapter rebuild: CliProcessConfig-driven CLIAdapter; injected-fetch APIAdapter; OpenCodeAdapter delegates to CLI transport per 06 §9; `compatibilityState` honestly 'assumed' until 06 §12 live checklist runs; deterministic m1/test/fake contract seam kept | 2026-08-27 session-2 |
| DEC-006 | 2.0.1 §7 schema conformance: all record fields added with spec names/nullability, optional at TS level; 'git-worktree' kind alias; ModelCapabilityRecord added; SPEC_REV bumped to 2.0.1 | 2026-08-27 session-2 |

## Pending decision inputs (for the independent audit)

- **F-010** — `Entity.schema_version` typed `number`; spec records use `"1.0.0"` string. Needs a decision: big-bang string migration vs dual-typed compatibility window.
- **F-008** — when/where the 06 §12 live-certification legs (opencode round-trip, real HTTP endpoint, Linux) get run.
