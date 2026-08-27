# Risk Register

Live register — updated 2026-08-27T15:00Z (Wave1-5). Sources: 10-SECURITY threat register, `.apex/FINDINGS.md`, verification gaps in `.apex/VERIFICATION.md`.

| Risk ID | Description | Impact | Probability | Mitigation | Status |
|---------|-------------|--------|-------------|------------|--------|
| RSK-001 | Dependency on a specific model leaking into core | High | Low | Non-negotiable rule: no hard-coded model names in core; `TeamAAdapter` boundary; acceptance B checks | MITIGATED (tested, V-052) |
| RSK-002 | `schema_version` typed `number` in TS, spec records use `"1.0.0"` string (F-010) — serialized records non-conformant until fixed | High | Certain | **CLOSED Wave2** — `Entity: string`, fixtures migrated, 156 green (V-064) | CLOSED |
| RSK-003 | Adapters not live-certified (06 §12 legs NOT_RUN: opencode round-trip, real HTTP endpoint, Linux) — `compatibilityState` honestly 'assumed' (F-008) | High (release gate) | Medium | Transport logic proven at Tier 3 (RealAdapters 32 tests incl. real process kill, full §5 matrix, SSE); schedule live-cert runs before release | OPEN |
| RSK-004 | Verification done on Windows only; Linux/macOS legs unproven (V-039) | Medium | Medium | CI matrix (ADR-010) runs ubuntu required; path logic is platform-aware (PathGate); run suite on Linux before release | OPEN |
| RSK-005 | RoomEngine implements 2/8 mention steps of 04 §5 (F-002): slash commands, canonical Hinglish phrases, role-hint weighting, model-id substring missing | Medium | Certain | **CLOSED Wave3** — full 8 steps + 19 §8 canonical, 156 green (V-066) | CLOSED |
| RSK-006 | `Database.runMigration` is a placeholder — 11 §8 backup-first migration with rollback not implemented (F-001). Schema upgrades would be unsafe | High (on upgrade) | Low (no upgrades yet) | **CLOSED AUDIT-001** — backup-first WAL checkpoint + file copy + rollback, Migration.test 1 passed (V-048) | CLOSED |
| RSK-007 | Single-writer lock heartbeat (19 §2, 15s) not implemented (FR-040 partial) — stale detection relies on current logic only | Medium | Medium | **CLOSED Wave1** — `LockManager.ts` atomic wx + 15s heartbeat + 60s stale + SQLite BEGIN IMMEDIATE hold, 5 tests (V-060) | CLOSED |
| RSK-008 | No CLI binary entrypoint wired (Phase-12 classes exist; `npx team-a` does not work). v1 UX currently library/programmatic only | Medium | Certain | **CLOSED Wave1** — `bin: team-a` → `dist/cli/main.js` (init/doctor/export/version/help), 6 CLIBinary tests (V-059) | CLOSED |
| RSK-009 | Performance measured on one (fast) machine only; low-end hardware headroom unknown | Low | Low | Perf suite ships in-repo for re-measurement; 19 §1 defines miss thresholds P1/P2 | OPEN |
| RSK-010 | better-sqlite3 native module ABI breaks across Node major versions | Low | Medium | Pin ^13; doctor reports DB open failures; CI matrix catches drift | MONITORED |
| RSK-011 | Backup/restore checksum path not fully real (FR-033/NFR-013) — restore reliability unproven | High (on restore) | Medium | **CLOSED AUDIT-001** — real sha256 per file + manifest checksum + verify pass + checksum-mismatch abort + pre-restore safety, 5 tests (V-047) | CLOSED |

## Closed risks
- Adapter transport was scaffolded ("Simulated" responses, lying cancel()) — **closed session-2** by the REQ-012 rebuild (V-033) after being detected via ledger re-verification.
- `.apex/snapshots/` baseline copies were picked up by Jest as test suites — **closed session-2** via `testPathIgnorePatterns` (F-009).
- RSK-002, RSK-005, RSK-006, RSK-007, RSK-008, RSK-011 — **closed Wave1-5** as above (V-048, V-060, V-064, V-066, V-068).
