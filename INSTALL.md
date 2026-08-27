# Team-A HIGH-END Installation Guide

**Version:** 1.0.0 (spec rev 2.0.1)
**Platforms:** Windows (verified on this machine), Linux (required by CI matrix, not yet run here — V-039), macOS (best-effort per ADR-010)

## Prerequisites
- Node.js >= 18 (developed on Node 24.16.0)
- Git >= 2.30 for isolated parallel worktrees; without it Team-A falls back to snapshot mode (`Environment.detectGit`)
- npm

## Install & verify

```bash
npm install          # dependencies (better-sqlite3 native module builds for your platform)
npx tsc --noEmit     # typecheck
npx eslint src       # lint
npm test             # full suite — 38 suites / 221 tests
npx tsc              # build -> dist/
```

All five commands are verified green as of 2026-08-27T23:30Z.

## Using the CLI binary

`team-a` is a real binary (`bin: { "team-a": "dist/cli/main.js" }`). Install globally or run via npx:

```bash
npm link   # or: npm install -g .
team-a init --project-root /path/to/project            # idempotent, lays out .team-a/ (11 §1, 13 §3)
team-a init --interactive --project-root <path>        # real readline wizard (12 §6)
team-a doctor --project-root <path>                    # 20-field health JSON (12 §7)
team-a status --project-root <path>                    # lock, journal count, tasks, rooms (read-only, 19 §2)
team-a start --project-root <path>                     # acquire lock + crash reconciliation (14 §5)
team-a stop --project-root <path>                      # end session / remove stale lock (19 §2)
team-a lock [--force-steal] --project-root <path>      # lock info; steal only when stale (19 §2)
team-a backup | backup list | restore <bk_id>          # checksum-verified backups (14 §9)
team-a task add --title "Fix bug" --priority P1        # insert task (first write creates DB, 11 §8)
team-a task list --project-root <path>
team-a teammate add --name QA --adapter api --model gpt-x --permissions review-only
team-a teammate list | model list
team-a room [archive <roomId>]
team-a chat "@Backend ye karo"                         # mention resolution + speaker (04 §5)
team-a secret add --ref gh_token --value <v>           # value never echoed (15 §4)
team-a secret list
team-a export [--archive] | team-a archive             # redacted package + manifest (15 §5)
team-a logs
team-a --version / --help
```

Rules: read-only commands (doctor/status/lock/logs/* list/export) never need the single-writer lock; write commands (init/start/backup/restore/task add/teammate add/room archive/chat/secret add) acquire it and exit 2 if another process holds it (19 §2).

## Using the library

```js
const ta = require('team-a_he'); // after npm install in the package, or require('./dist/index.js') locally

// Initialize a project environment (idempotent, real fs)
ta.Environment.initialize('/path/to/project');

// Run the setup wizard (real validation, writes .team-a/ state)
const wizard = ta.Wizard.runSetup('/path/to/project', false);

// Environment health check — 20-field JSON report (fs/DB/crypto/adapters)
const report = ta.Doctor.runChecks('/path/to/project');

// Adapters
const cli = new ta.CLIAdapter({ executable: 'opencode', argsTemplate: ['run', '--model', '{model}'], promptTransport: 'arg' });
const api = new ta.APIAdapter({ baseUrl: 'https://api.example.com/v1', shape: 'chat-completions', auth: { type: 'bearer', token: '<resolved-by-policy>' } });
const fake = new ta.FakeAdapter(); // deterministic orchestration tests, 06 §11
```

## Configuration
- `.team-a/config.local.json` holds credentials and per-adapter overrides (06 §4/§8). **Never committable** (11 §gitignore). Secrets are referenced, not inlined in committable config (non-negotiable #9).
- Adapter pricing tables live in `config.local.json` with `pricing_version`; missing price → `tokens-only`, never guessed USD (06 §10).

## Adapters status (06 §12 honesty)
All real adapters report `compatibilityState: 'assumed'` until live-certification runs are recorded: live opencode round-trip, real HTTP endpoint, Linux leg (V-037..V-039 NOT_RUN). `FakeAdapter` is fully certified for deterministic testing.

## Troubleshooting
- `better-sqlite3` build failure → needs build tools for your platform (node-gyp); doctor reports DB open failures.
- `opencode` not in PATH → OpenCodeAdapter health reports OFFLINE with detail; remaining adapters operate normally (06 §9). Run `Doctor.runChecks()` for the full adapter report.
- Lock refused → another process holds the single-writer lock; run `team-a lock` to see holder, `team-a doctor` for heartbeat age (19 §2). Stale locks (>60s heartbeat or dead pid) can be removed with `team-a lock --force-steal` after confirming the holder is gone.
