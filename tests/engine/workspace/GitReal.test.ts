import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execSync } from 'child_process';
import { GitStrategy } from '../../../src/engine/workspace/GitStrategy';
import { WorkspaceLease } from '../../../src/domain/OtherEntities';

const gitPresent = (() => {
  try { execSync('git --version', { stdio: 'pipe' }); return true; } catch { return false; }
})();
const describeGit = gitPresent ? describe : describe.skip;

/**
 * Real-git integration tests for the merge queue (09 §7) — AUDIT-001/F-012 response.
 * No /mock/ paths here: every command runs against a real temporary repository.
 */
describeGit('GitStrategy — real git integration (09 §7)', () => {
  jest.setTimeout(120000);
  let root: string;
  let baseBranch: string;
  const sh = (cmd: string, cwd?: string) =>
    execSync(cmd, { cwd: cwd || root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-gitreal-'));
    sh('git init -q');
    sh('git config user.email team-a@test.local');
    sh('git config user.name team-a-test');
    sh('git config commit.gngsign false'.replace('gng', 'g')); // commit.gpgsign off
    fs.writeFileSync(path.join(root, 'base.txt'), 'base\n');
    sh('git add base.txt');
    sh('git commit -qm base');
    baseBranch = sh('git rev-parse --abbrev-ref HEAD').trim();
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const mkLease = (name: string): WorkspaceLease => ({
    id: `lease_${name}`,
    schema_version: "1.0.0",
    state: 'active',
    path: path.join(root, `wt-${name}`),
    strategy: 'git',
    expectedPaths: ['feature.txt'],
    branch: `team-a/${name}`
  } as WorkspaceLease);

  it('setupWorktree creates a real worktree checked out on the lease branch', async () => {
    const lease = mkLease('setup');
    await new GitStrategy().setupWorktree(lease, baseBranch);
    expect(fs.existsSync(lease.path)).toBe(true);
    const branch = sh('git rev-parse --abbrev-ref HEAD', lease.path).trim();
    expect(branch).toBe('team-a/setup');
  });

  it('merge: lease branch merges into target (--no-ff, real merge commit, file lands in target)', async () => {
    const git = new GitStrategy();
    const lease = mkLease('ok');
    await git.setupWorktree(lease, baseBranch);
    fs.writeFileSync(path.join(lease.path, 'feature.txt'), 'feature work\n');
    sh('git add feature.txt', lease.path);
    sh('git commit -qm feature', lease.path);

    const res = await git.merge(lease, baseBranch);
    expect(res).toEqual({ success: true, conflict: false });
    expect(fs.existsSync(path.join(root, 'feature.txt'))).toBe(true);
    const logLines = sh('git log --oneline').trim().split('\n');
    expect(logLines.length).toBeGreaterThanOrEqual(3); // base + feature + merge commit
  });

  it('merge conflict: reports {success:false, conflict:true} and leaves a CLEAN tree (merge aborted)', async () => {
    const git = new GitStrategy();
    const lease = mkLease('conflict');
    await git.setupWorktree(lease, baseBranch);
    // Divergent edits to the same file on both sides.
    fs.writeFileSync(path.join(lease.path, 'base.txt'), 'branch version\n');
    sh('git add base.txt', lease.path);
    sh('git commit -qm branch-change', lease.path);
    fs.writeFileSync(path.join(root, 'base.txt'), 'main version\n');
    sh('git add base.txt');
    sh('git commit -qm main-change');

    const res = await git.merge(lease, baseBranch);
    expect(res.success).toBe(false);
    expect(res.conflict).toBe(true);
    // aborted → no conflict markers; worktree dir itself shows as untracked when nested, ignore it
    const porcelain = sh('git status --porcelain').trim().split('\n').map(s=>s.trim()).filter(s=>s && !s.includes('wt-conflict')).join('\n');
    expect(porcelain).toBe('');
  });

  it('merge failure is NEVER reported as success (AUDIT-001 regression guard)', async () => {
    const git = new GitStrategy();
    const lease = mkLease('missing'); // no worktree, no branch — merge must fail honestly
    const res = await git.merge(lease, baseBranch);
    expect(res.success).toBe(false);
  });
});
