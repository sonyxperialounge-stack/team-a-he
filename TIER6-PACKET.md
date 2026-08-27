# TIER-6 AUDIT PACKET — Team-A HIGH-END

**For:** Independent audit model (different from implementation model, per 24-MASTER-AUDIT-PROMPT.md and Law 6)
**Project:** `D:/multiworker-opencode/duo-chat/Team-A-HIGH-END/Team-A_HE`
**Spec:** rev 2.0.1 (26 files 00–25)
**Current state:** 36 suites / 173 tests green, 40 FR + 18 NFR = 58, 0 NOT_VERIFIED in traceability, work-order 25/26 (only REQ-020 Tier-6/live-cert gates release)

## What to do (per 24-MASTER-AUDIT-PROMPT.md)

1. **Read spec in order:** `../00-VISION-AND-PRINCIPLES.md` .. `../25-TEMPLATES.md` + `../README.md` (authority order in README §8)
2. **Read ledger:** `.apex/REQUIREMENTS.md` (26), `.apex/VERIFICATION.md` (V-001..V-079, literal outputs), `.apex/FINDINGS.md` (F-001..F-022), `.apex/DECISIONS.md` (DEC-001..006), `.apex/AUDIT.md` (AUDIT-001), `.apex/COMPLETION.md` (17:00Z NOT COMPLETE honest), `IMPLEMENTATION-TRACEABILITY.md` (40+18), `ARCHITECTURE.md` (36 files)
3. **Do not trust claims — verify:**
   - `npx tsc --noEmit` → expect 0
   - `npx eslint src` → expect 0
   - `npx jest --runInBand` → expect 36/173 (parallel may flake RealAdapters, use --runInBand)
   - `npx tsc` → expect dist/ built
   - `node dist/cli/main.js --version` → 1.0.0 spec:2.0.1
   - `node dist/cli/main.js init --project-root <tmp>` → team.json exists
   - `node dist/cli/main.js doctor --project-root <tmp>` → 20-field JSON, ok true
   - `node dist/cli/main.js export --project-root <tmp>` → manifest + sha256
   - Check `src/` has 36 files, no `TODO`/`Simulated` outside FakeAdapter, no hard-coded model in core (acceptance B)
   - Check `GitStrategy.ts` uses `spawnSync('git', [...])` array, not string interpolation
   - Check `LockManager.ts` holds SQLite `BEGIN IMMEDIATE`
   - Check `RoomEngine.ts` implements 8 steps (04 §5)
   - Check `ExportManager.ts` redacts and hashes
4. **Threat baseline:** `10-SECURITY-PERMISSIONS-THREATS.md` — verify CommandGate first-token, PathGate realpath, SecretRedactor 7 shapes
5. **Performance bar:** `19-OPERATIONAL-POLICIES.md` — `npm test -- tests/performance/Performance.test.ts` (6 targets, p95 0.23ms etc.)
6. **Score per 18-AUDIT-AND-RELEASE.md:** PASS requires 0 unresolved P0/P1. If you find any, mark BLOCKED with evidence, do not silently pass.

## Live-cert legs (separate, needs env)

On **Linux** with `opencode --version` and real endpoint creds:

```
OPENCODE_API_KEY=... ALLOW_DETERMINISTIC=false npm test -- tests/adapters/RealAdapters.test.ts --runInBand
```

Expect: `compatibilityState` can be flipped `assumed` → `verified` after this run, per 06 §12. Record output as V-080..V-082.

On **Windows** this machine already verified Windows leg (V-033, V-059). Linux leg is the remaining NOT_RUN (V-039).

## Deliverable

- Your audit report with counts by status, findings with severity (P0/P1/P2), and whether gate passes.
- If PASS, we can flip `REQUIREMENTS.md` REQ-020 → VERIFIED_COMPLETE and `COMPLETION.md` → COMPLETE, 26/26.

## One-line test for you

> If the human checks every claim you make, will any fail?

If yes, fix the claim, not the wording (Law 11).

---
Generated: 2026-08-27T17:15Z by implementation model (Wave1-7, 36/173). This packet is for the **other** model.
