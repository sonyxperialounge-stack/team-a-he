# Team-A HIGH-END Implementation Plan

Canonical project plan mapping to `../17-IMPLEMENTATION-WORK-ORDER.md`. Status as of 2026-08-27T11:10Z (session-2 close). Evidence: `.apex/REQUIREMENTS.md`, `.apex/VERIFICATION.md`.

| Phase | Scope | Status | Evidence / Notes |
|-------|-------|--------|------------------|
| 0 | Intake artifacts (this document set + traceability) | DONE | REQ-000, V-013; docs refreshed session-2 |
| 1 | Foundation (TS strict, Jest, build) | DONE | REQ-001, V-001/V-002 |
| 2 | Domain model (Task 14-state machine, entities) | DONE | REQ-002, V-003 |
| 3 | Persistence (SQLite WAL, event journal one-txn) | DONE | REQ-003, V-004; migration runner still placeholder (F-001) |
| 4 | Adapter contract + FakeAdapter (13 scenarios) | DONE | REQ-004, V-005 |
| 5 | RoomEngine (mention 1.0/0.95, speaker +3/-2) | DONE (partial spec coverage) | REQ-005, V-006; only 2/8 mention steps of 04 §5 (F-002) |
| 6 | TaskEngine (DAG, DFS deadlock, P0>P1) | DONE | REQ-006, V-007 |
| 7 | ContextBuilder (pack contract, 24k budget, overflow) | DONE | REQ-007, V-016 |
| 8 | PolicyEngine (8-step) + Command/Path gates | DONE | REQ-008, V-008 |
| 9 | Workspace (Git worktrees real execSync, snapshot real fs, preflight) | DONE | REQ-009..011, V-017..V-019 |
| 10 | Real Adapters (OpenCode, CLI, API) | DONE (live-cert pending) | REQ-012, V-033..V-036; real transports, 32 tests; §12 live legs NOT_RUN (V-037..V-039, F-008) |
| 11 | ReviewPipeline (merge gates) | DONE | REQ-013, V-009 |
| 12 | CLI (Wizard real validation, Doctor 20-field real checks) | DONE (classes, no bin) | REQ-014/015, V-020/V-021; no CLI binary entrypoint wired yet (RSK-008) |
| 13 | Bootstrap (Environment real fs/OS/Git/RAM) | DONE | REQ-016, V-022 |
| 14 | Recovery (in-memory + real DB reconciliation) | DONE | REQ-017, V-023 |
| 15 | Hardening (SecretRedactor shape scanner, entrypoint, redaction) | DONE | REQ-018/019, V-014/V-015 |
| 16 | Independent audit | NOT RUN | Requires different model per 24-MASTER-AUDIT-PROMPT (V-044); feed: `.apex/` ledger + FINDINGS F-001/F-002/F-008/F-010/F-011 |
| 17 | Remediation (audit findings) | BLOCKED on 16 | — |
| 18 | Acceptance | AUTOMATED PART DONE | REQ-020: 16 acceptance scenarios (A–J + gates) PASS (V-027) + 6/6 perf targets PASS (V-041); Tier-6 manual adversarial legs NOT_RUN (V-043/V-044) |
| 19 | Release | NOT STARTED | Gate: audit clean + live-cert legs + docs match behavior |

## Ordering rule
Work order followed exactly; no dependency-driven reordering was needed. Deviations are recorded as DEC entries in `.apex/DECISIONS.md`, not silent.

## Next actions (risk order)
1. Phase 16 independent audit (different model/session).
2. F-010 schema_version conformance (own REQ, large blast radius).
3. F-008 live-certification legs when environment allows.
4. F-001 backup-first migration runner (11 §8), F-002 full 8-step mention (04 §5), FR-033/NFR-013 real backup checksums, FR-040 lock heartbeat (19 §2).
