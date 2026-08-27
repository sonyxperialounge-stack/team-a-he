<div align="center">

# 🧠 Team-A HIGH-END

**Multi-Agent Orchestration Framework — Hand a single file to any AI, and it does everything end-to-end.**

A production-ready TypeScript framework for orchestrating multiple AI agents (teammates) that collaborate on tasks — with real process/HTTP adapters, SQLite WAL persistence, event journaling, crash recovery, security gates, and a single-writer lock.

`team-a` CLI · Library API · 223 tests · 100% automatable code complete

</div>

---

## 📖 Table of Contents

- [What is this?](#-what-is-this)
- [The "Hand it to any AI" concept](#-the-hand-it-to-any-ai-concept)
- [Features](#-features)
- [Architecture](#-architecture)
- [Quick Start](#-quick-start)
- [CLI Commands](#-cli-commands)
- [Library API](#-library-api)
- [Project Structure](#-project-structure)
- [Testing & Verification](#-testing--verification)
- [Security](#-security)
- [Documentation](#-documentation)
- [Known Limitations (honest)](#-known-limitations-honest)
- [License](#-license)

---

## 🤔 What is this?

**Team-A HIGH-END** is a framework that turns **one human + one AI** into a **whole team of agents**.

You describe what you want — *"Build me a chat app where two agents can talk to each other"* — and the system:

1. Breaks your requirement into **prioritized tasks** (P0 → P3)
2. Spins up **teammates** (Backend, Frontend, Reviewer...) via real adapters (OpenCode CLI, HTTP API, or process)
3. Schedules tasks with **dependency graphs** (DAG, deadlock-free)
4. Manages **mentions & speaker selection** (`@Backend please take this task` → resolves to the right agent)
5. Persists everything in **SQLite WAL** with an **event journal** (auditable, recoverable)
6. Enforces **security policies** (command gates, path gates, secret redaction, permission profiles)
7. Backs up with **checksum verification** and exports **redacted packages**

---

## 🤖 The "Hand it to any AI" concept

> **The whole point: you hand a single file to ANY AI, and the AI does everything — start to finish. You just describe what you want, in any language.**

### `start-here.md`

This repo ships with **[`start-here.md`](./start-here.md)** — a self-contained execution guide. Give it to any AI (opencode, Claude, GPT, Gemini — it doesn't matter) and say:

```
Read start-here.md, then do this: "Build me a notes app with login"
```

The AI will:

1. ✅ Read the guide (identity, rules, flow, commands, API)
2. ✅ Break your requirement into P0-P3 tasks
3. ✅ Set up the project
4. ✅ Implement + test every task (`tsc` + `eslint` + `jest`)
5. ✅ Run the quality gate
6. ✅ Create a backup + redacted export
7. ✅ Give you a simple report — what was built, how to run it

**You just type your requirement in your own language. The AI handles the rest.**

### The 10 AI Rules (in `start-here.md`)

| # | Rule |
|---|------|
| 1 | **No lying** — if something didn't work, say so |
| 2 | Never weaken tests — fix the code |
| 3 | Every feature ships with tests |
| 4 | Run `tsc --noEmit` + `eslint` + `test` + `build` at every phase end |
| 5 | Never print secrets — store via `team-a secret add` |
| 6 | Never pollute the production folder — use temp dirs in tests |
| 7 | Keep the user simple — less jargon, more done |
| 8 | Backup at the end of every job (`team-a backup`) |
| 9 | Live model calls only if a real runtime is available — otherwise be honest |
| 10 | Respect the lock rules — write commands need the single-writer lock |

---

## ✨ Features

### Orchestration
- **TaskEngine** — DAG scheduling, deadlock detection (DFS), P0 > P1 > P2 > P3 priority, contract-first gate (tasks blocked until contract frozen)
- **RoomEngine** — 8-step mention resolution (`/name`, `@id`, `@alias`, display name, role hints, model substring) with confidence scores; speaker selection (+3 mention, +2 task owner, skips unhealthy teammates)
- **ReviewPipeline** — merge eligibility gates (blocked by open/acknowledged critical-major findings)

### Adapters (real transports)
- **OpenCodeAdapter** — `opencode run --model {model}` via CLI transport
- **CLIAdapter** — array-based spawn (no shell injection), PATH resolution + sha256 (TH-25), `.cmd` shims, stdin/arg/tempfile prompt transports, 10MB tail-kept output cap, deadline kill → TIMEOUT, taskkill/SIGTERM→SIGKILL cancellation, streaming
- **APIAdapter** — OpenAI-compatible (`/chat/completions` + `/responses`), full error normalization (AUTH/RATE_LIMIT/QUOTA/TIMEOUT/NETWORK/...), exponential backoff + jitter, SSE streaming with malformed-mid-stream retry, usage honesty (tokens-only, never invented USD)
- **FakeAdapter** — deterministic testing (13 scenarios, error injection, cancellation semantics)

### Persistence
- **SQLite WAL** — 16 tables (events, tasks, decisions, findings, leases, locks, idempotency, rooms, sessions, contracts, checkpoints, backups, archive...)
- **EventJournal** — event + projection in one transaction, monotonic seq
- **LockManager** — single-writer lock: atomic `O_EXCL`, 15s heartbeat, stale detection (>60s or dead pid), never silently stolen, SQLite `BEGIN IMMEDIATE` hold
- **IdempotencyManager** — dedupe operations
- **Backup/Restore** — sha256 per file + manifest checksum, verify-by-re-read, checksum-mismatch abort, pre-restore safety backup

### Security
- **PolicyEngine** — 8-step evaluation (DISABLED → deny, profile classes, lease boundary, destructive command detection, provenance rules)
- **CommandGate** — blocks env dumps, shell metacharacters, reverse-shell shapes, quoted command-name evasion
- **PathGate** — lexical + realpath (symlink/junction) containment, UNC protection
- **SecretRedactor** — known-value + 7 shape regexes (AWS, OpenAI, GitHub PAT, Slack, private keys, Bearer, JSON secrets), deep object redaction
- **Permissions** — 11 permission classes × 3 profiles (coding / review-only / release)

### Ops
- **Doctor** — 20-field live health report (lock, git, adapters+hash, journal count, backups, quarantine, pricing age)
- **ExportManager** — redacted package with per-file sha256 + events.hashes + manifest (archive support, binary-safe)
- **Metrics** — counters + bounded histograms (p95), wired into EventJournal
- **RecoveryManager** — DB-backed crash reconciliation (TASK_MARKED_UNCERTAIN → CRASH_RECOVERY_STARTED → STATE_RECONCILED), unique event IDs

---

## 🏗️ Architecture

```
┌─────────────────────────────────────────────────────┐
│                      CLI (team-a)                    │
│   init · doctor · status · start · stop · lock ·    │
│   task · teammate · model · room · chat · secret ·  │
│   backup · restore · export · logs                  │
└──────────────┬──────────────────────────────────────┘
               │
┌──────────────▼──────────────────────────────────────┐
│                    ENGINE                           │
│  RoomEngine │ TaskEngine │ ReviewPipeline           │
│  ContextBuilder │ RecoveryManager │ RoomRenderer    │
└──────────────┬──────────────────────────────────────┘
               │
┌──────────────▼──────────────────────────────────────┐
│                  ADAPTERS                           │
│  OpenCode │ CLI (process) │ API (HTTP) │ Fake       │
└──────────────┬──────────────────────────────────────┘
               │
┌──────────────▼──────────────────────────────────────┐
│                PERSISTENCE                          │
│  SQLite WAL · EventJournal · LockManager ·          │
│  IdempotencyManager · Backups                       │
└──────────────┬──────────────────────────────────────┘
               │
┌──────────────▼──────────────────────────────────────┐
│                  SECURITY                           │
│  PolicyEngine │ CommandGate │ PathGate │            │
│  SecretRedactor │ Permissions                       │
└─────────────────────────────────────────────────────┘
```

**Module map** (spec-compliant layout — see [ARCHITECTURE.md](./ARCHITECTURE.md)):

```
src/
├── adapters/       TeamAAdapter contract, CLI/API/OpenCode/Fake transports
├── bootstrap/      Environment detection (OS/Git/RAM)
├── cli/            main.ts (19 commands), Wizard, Doctor
├── domain/         Entities, Contract state machine, Serialization, Permissions
├── engine/         RoomEngine, TaskEngine, ReviewPipeline, ContextBuilder,
│                   RecoveryManager, RoomRenderer
│   └── workspace/  GitStrategy, SnapshotStrategy, WorkspaceManager
├── export/         ExportManager (redacted, hashed, manifest)
├── observability/  Metrics (counters, bounded histograms)
├── persistence/    Database (WAL), EventJournal, LockManager, Idempotency
└── security/       PolicyEngine, CommandGate, PathGate, SecretRedactor
```

---

## 🚀 Quick Start

### Prerequisites
- **Node.js ≥ 18** (developed on 24.x)
- **Git ≥ 2.30** for isolated worktrees (falls back to snapshot mode otherwise)
- **npm**

### 1. Install

```bash
git clone https://github.com/sonyxperialounge-stack/team-a-he.git
cd team-a-he
npm install          # deps (better-sqlite3 native build)
npm link             # optional: makes `team-a` available globally
npx tsc              # build -> dist/
```

### 2. Verify

```bash
team-a --version
# 1.0.0 spec:2.0.1

npx tsc --noEmit && npx eslint src && npm test && npx tsc
# All green: 38 suites / 223 tests
```

### 3. Initialize your project

```bash
cd /path/to/your/project
team-a init --project-root .            # default 3 teammates
team-a init --interactive --project-root .   # guided wizard
```

### 4. Work

```bash
team-a task add --title "Auth API" --priority P0 --project-root .
team-a chat "@Backend please take the login API task" --project-root .
team-a start --project-root .           # session + crash recovery
team-a backup --project-root .          # checksum-verified backup
team-a doctor --project-root .          # 20-field health check
```

---

## ⌨️ CLI Commands

| Command | What it does | Lock? |
|---------|--------------|-------|
| `team-a init [--interactive]` | Set up `.team-a/` structure + team.json | ✅ |
| `team-a doctor` | 20-field health report (JSON) | ❌ |
| `team-a status` | Lock, journal count, tasks, rooms | ❌ |
| `team-a start` | Acquire lock, crash reconciliation, SESSION_STARTED | ✅ |
| `team-a stop` | End session / remove stale lock | — |
| `team-a lock [--force-steal]` | Lock info; steal only when stale | ❌ |
| `team-a task add --title X --priority P0..P3` | Insert task (first write creates DB) | ✅ |
| `team-a task list` | List tasks | ❌ |
| `team-a teammate add --name X --adapter a --model m [--permissions p]` | Add teammate | ✅ |
| `team-a teammate list` / `team-a model list` | Roster / models | ❌ |
| `team-a room [archive <id>]` | Rooms summary / archive | ❌ / ✅ |
| `team-a chat "<message>"` | Mention resolution + speaker selection | ✅ |
| `team-a secret add --ref r --value v` | Store secret (value never echoed) | ✅ |
| `team-a secret list` | Show secret refs only | ❌ |
| `team-a backup` / `backup list` | Create / list checksum-verified backups | ✅ / ❌ |
| `team-a restore <bk_id>` | Restore (checksum-abort, pre-restore safety) | ✅ |
| `team-a export [--archive]` / `team-a archive` | Redacted package + manifest | ❌ |
| `team-a logs` | List `.team-a/logs/` | ❌ |
| `team-a --version` / `--help` | Info | ❌ |

**Lock rules:** read-only commands never need the lock; write commands acquire it and exit `2` if another process holds it. Stale locks (>60s heartbeat or dead pid) can be force-stolen after confirming the holder is gone.

---

## 📚 Library API

```js
const ta = require('team-a_he');       // or require('./dist/index.js')

// ── Environment ─────────────────────────────────────────
ta.Environment.initialize('/path/to/project');           // idempotent, real fs
ta.Environment.detectGit();                              // { present, version, worktreesOk }
ta.Environment.getDefaultConcurrency();                  // 3 if RAM <8GB else 5

// ── Adapters (real model transports) ────────────────────
const opencode = new ta.OpenCodeAdapter({
  executable: 'opencode',
  argsTemplate: ['run', '--model', '{model}'],
  promptTransport: 'arg'
});
const api = new ta.APIAdapter({
  baseUrl: 'https://api.example.com/v1',
  shape: 'chat-completions',
  auth: { type: 'bearer', token: process.env.API_KEY }   // resolved by Policy, never read in core
});
await opencode.healthCheck();                            // { state: 'READY', detail: 'resolved ... sha256:...' }
await api.send({ model: 'gpt-x', contextPack: '...', stream: false });

// ── Task DAG ────────────────────────────────────────────
const engine = new ta.TaskEngine();
engine.addTask(task1);
engine.addTask(task2);
engine.addDependency('task2', 'task1');                  // task2 needs task1 (cycle -> throws)
engine.getRunnableTasks();                               // P0 > P1 > P2 > P3, deps satisfied

// ── Mention resolution & speaker ────────────────────────
const mentions = ta.resolveMentions('@Backend please take this', teammates);
const speaker = ta.selectSpeaker(teammates, mentions);   // +3 mention, +2 owner

// ── Security policy ─────────────────────────────────────
const result = new ta.PolicyEngine().evaluate({
  actor: teammate, permissionClass: 'project_write',
  action: 'write', path: '/lease/file.ts', task,
  workspaceLeaseRoot: '/lease'
});                                                      // 'allow' | 'deny' | 'APPROVAL_REQUESTED'

// ── Persistence (SQLite WAL) ────────────────────────────
const db = new ta.DatabaseManager('/path/.team-a/state/team-a.db');
const journal = new ta.EventJournal(db);
journal.appendEventAndProject({ event_id: 'evt_1', event_type: 'TASK_STARTED', payload: {} }, () => {});

// ── Recovery + Backup ───────────────────────────────────
await ta.RecoveryManager.reconcileWithDB(db, journal);   // 9-step reconciliation
const id = ta.RecoveryManager.createBackup('manual', 'all', '/path');
ta.RecoveryManager.restoreBackup(id, '/path');           // checksum-abort, pre-restore safety

// ── Export (redacted) ───────────────────────────────────
const redactor = new ta.SecretRedactor();
const mgr = new ta.ExportManager('/path', redactor);
mgr.export({ includeArchive: true });                    // manifest + hashes + redaction count

// ── Metrics ─────────────────────────────────────────────
ta.globalMetrics.inc('tasks_started_total');
ta.globalMetrics.observe('task_duration_ms', 1200);
ta.globalMetrics.snapshot();                             // counters + p95 histograms
```

---

## 📁 Project Structure

```
team-a-he/
├── src/                  # 37 source files (TypeScript, strict)
├── tests/                # 38 test suites / 223 tests
├── dist/                 # build output (CLI binary: dist/cli/main.js) — gitignored
├── node_modules/         # deps — gitignored
├── .team-a/              # runtime state (created by `team-a init`) — gitignored
├── package.json          # bin: team-a, main: dist/index.js
├── tsconfig.json         # strict, ES2022, CommonJS
├── jest.config.js        # ignores .apex/ dist/ node_modules
├── eslint.config.js      # flat config (v9)
└── *.md                  # docs (see Documentation below)
```

---

## 🧪 Testing & Verification

```bash
npx tsc --noEmit          # types — 0 errors
npx eslint src            # lint — 0 warnings
npx tsc                   # build — dist/
npm test                  # or: npx jest --runInBand — 38 suites / 223 tests
```

**Coverage highlights:**
- 16 acceptance tests (A-R) asserting real behavior
- 32 real-transport adapter tests (process spawn/kill, SSE, tempfile, sha256)
- 4 real-git integration tests (worktree, merge, conflict-abort, never-success guard)
- 6 performance tests (19 §1 targets — event-append p95 0.23ms < 25ms, startup 75ms < 3s, RoomRenderer 1k scrollback 11ms < 1s)
- Security suites: CommandGate, PathGate (incl. symlink/junction), PolicyEngine, SecretRedactor, Threat scenarios

---

## 🔐 Security

- **Single-writer lock** — atomic acquire, heartbeat, stale detection, no silent stealing
- **Command gate** — blocks env dumps, injection metacharacters, reverse shells
- **Path gate** — lexical + realpath containment, symlink/junction escape blocked, UNC protection
- **Policy engine** — 11 permission classes, 3 profiles, lease-boundary enforcement, destructive-command detection
- **Secret redaction** — 7 shape patterns + known-value registry, applied to events/logs/exports/doctor
- **Exports** — per-file sha256, events.hashes, manifest; binary-safe; secrets never raw
- **Backups** — checksum-verified before usable, restore aborts on mismatch, pre-restore safety backup

---

## 📄 Documentation

| File | What it covers |
|------|----------------|
| [`start-here.md`](./start-here.md) | **Hand this to any AI** — full execution guide (rules, flow, commands, API) |
| [`INSTALL.md`](./INSTALL.md) | Installation + usage guide |
| [`ARCHITECTURE.md`](./ARCHITECTURE.md) | Module layout, design decisions |
| [`ARCHITECTURE-DECISIONS.md`](./ARCHITECTURE-DECISIONS.md) | Recorded decisions (DEC-001..006) |
| [`TEST-PLAN.md`](./TEST-PLAN.md) | Test strategy + performance targets |
| [`IMPLEMENTATION-TRACEABILITY.md`](./IMPLEMENTATION-TRACEABILITY.md) | 40 FR + 18 NFR mapped to files/tests |
| [`IMPLEMENTATION-PLAN.md`](./IMPLEMENTATION-PLAN.md) | Phased work order |
| [`RISK-REGISTER.md`](./RISK-REGISTER.md) | Risks, mitigations, status |
| [`PROGRESS.md`](./PROGRESS.md) | Current status, last verified cascade |
| [`CHANGELOG.md`](./CHANGELOG.md) | Version history |
| [`TIER6-PACKET.md`](./TIER6-PACKET.md) | Independent audit packet |

---

## ⚠️ Known Limitations (honest)

| Item | Status |
|------|--------|
| **Live-certification legs** (real opencode round-trip, real HTTP endpoint, Linux matrix) | ⏳ NOT_RUN — needs a Linux machine with live runtime + credentials (see V-037..V-039) |
| **Tier-6 independent audit** | ⏳ NOT_RUN — must be a different model/session; packet ready in TIER6-PACKET.md |
| **Adapters `compatibilityState`** | `assumed` until the live checklist is recorded — honest by design |
| **`chat` CLI command** | Resolves mentions + speaker only; live model call requires an adapter + real runtime config |

---

## 📜 License

ISC — see [LICENSE](./LICENSE).

---

<div align="center">

**Built with ❤️ — 100% automatable code complete.**

</div>
