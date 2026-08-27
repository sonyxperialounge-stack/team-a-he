# Test Plan

Strategy for verifying Team-A HIGH-END against `../16-TESTING-CI-ACCEPTANCE.md` and the 19 §1 operational targets. Current state: **26 suites / 129 tests, all green** (V-042, 2026-08-27).

## Test layers

| Layer | Purpose | Where |
|-------|---------|-------|
| Unit | Single module behavior, deterministic | `tests/domain/`, `tests/engine/`, `tests/security/`, `tests/persistence/`, `tests/cli/`, `tests/bootstrap/` |
| Contract | Adapter interface + error normalization (06 §5/§7/§8) with real processes and injected fetch — no live paid calls | `tests/adapters/Adapters.test.ts`, `tests/adapters/RealAdapters.test.ts`, `tests/adapters/FakeAdapter.test.ts` |
| Acceptance | Product scenarios A–J + quality gates (16 §4–§6) | `tests/acceptance/Acceptance.test.ts` (16 tests) |
| Performance | 19 §1 v1 targets, measured with literal output | `tests/performance/Performance.test.ts` (6 tests) |
| Hardening | Unicode paths, OS file differences, workspace threats | `tests/engine/Hardening.test.ts`, `tests/engine/workspace/Threats.test.ts` |
| Entrypoint | Barrel exports, VERSION/SPEC_REV | `tests/index.test.ts` |

## Suite inventory (26)

```
tests/acceptance/Acceptance.test.ts        tests/engine/RecoveryManager.test.ts
tests/adapters/Adapters.test.ts            tests/engine/ReviewPipeline.test.ts
tests/adapters/FakeAdapter.test.ts         tests/engine/RoomEngine.test.ts
tests/adapters/RealAdapters.test.ts        tests/engine/TaskEngine.test.ts
tests/bootstrap/Bootstrap.test.ts          tests/engine/workspace/GitStrategy.test.ts
tests/cli/CLI.test.ts                      tests/engine/workspace/SnapshotStrategy.test.ts
tests/domain/Serialization.test.ts         tests/engine/workspace/Threats.test.ts
tests/domain/TaskStateMachine.test.ts      tests/engine/workspace/WorkspaceManager.test.ts
tests/engine/ContextBuilder.test.ts        tests/index.test.ts
tests/engine/Hardening.test.ts             tests/performance/Performance.test.ts
tests/persistence/Persistence.test.ts      tests/security/{CommandGate,PathGate,PolicyEngine,
                                           SecretRedactor,Threats}.test.ts
```

## Acceptance coverage (16 §4 scenarios)

A (3-agent discussion) · B (team registry) · C (group chat/mention/interrupt) · D (tasks/deadlock/handoff) · E (persistence/restart reconcile) · F (interrupt scheduling) · G (read-only reviewer) · H (adapter contract + usage honesty) · I (context budget/overflow) · J (CLI init/doctor/wizard) · K (suite green, no theatre) + gate scenarios — all automated in `Acceptance.test.ts` (16 tests, V-027).

**Not automated (honest NOT_RUN):** Tier-6 manual adversarial legs per 18 §5 (kill mid-merge, stale-lock steal attempts, symlink traversal, secret-in-export probe) → V-044; room-render scrollback perf (no renderer exists) → V-043.

## Performance targets (19 §1) — measured 2026-08-27, V-041

| Metric | Target | Measured (this machine) |
|---|---|---|
| Event append p95 (10k) | < 25 ms | 0.233 ms |
| Context pack build p95 | < 500 ms | 0.062 ms |
| Mention + intent p95 | < 50 ms | 0.039 ms |
| Task graph ops (500 tasks) p95 | < 200 ms | 0.134 ms |
| Startup reconciliation (100 tasks) | < 10 s | 1.0 ms |
| Startup-to-prompt proxy | < 3 s | 38 ms (proxy: module load + DB open; full CLI loop not implemented, F-011) |

Miss by >2x = P2, >5x = P1 (19 §1). Re-run any time: `npm test -- tests/performance/Performance.test.ts`.

## Commands

```
npx tsc --noEmit        # types (Tier 2)
npx eslint src          # lint (Tier 2)
npm test                # full suite — 26 suites / 129 tests (Tier 4)
npx tsc                 # build → dist/ (Tier 4)
```

## Anti-gaming rules enforced (03-EVIDENCE)
No skipped/xfail tests, no weakened assertions, no test narrowing. Test modifications are explicit with reason — to date: SecretRedactor format update (DEC-001) and SPEC_REV assertion bump 2.0.0→2.0.1 (DEC-006), both recorded.

## CI (16 §8, ADR-010)
`windows-latest` + `ubuntu-latest` required, `macos-latest` best-effort. Unit + contract + fake-adapter suites run with **no live paid calls** (adapter contract tests use real local processes and injected fetch). Windows leg proven on this machine; Linux leg NOT_RUN here (V-039). Release package must include a machine-readable test summary.
