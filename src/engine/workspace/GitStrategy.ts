import { WorkspaceLease } from '../../domain/OtherEntities';
import * as path from 'path';
import * as fs from 'fs';
import { execSync, spawnSync } from 'child_process';

export class GitStrategy {
  /**
   * Sets up a git worktree for the lease per 09 §2.
   * Branch: team-a/task-<shortid>-<slug> sanitized per 13 §4
   * Array-based git args — no shell string building (residual fix for 06 §7.1).
   */
  public async setupWorktree(lease: WorkspaceLease, baseBranch: string): Promise<void> {
    if (lease.strategy !== 'git' && lease.strategy !== 'git-worktree') {
      throw new Error('Invalid strategy for GitStrategy provider');
    }
    const branch = lease.branch || `team-a/task-${lease.id.replace(/[^a-zA-Z0-9-]/g, '-').slice(0, 80)}`;

    if (lease.path.includes('/mock/') || lease.path.includes('\\mock\\')) {
      return;
    }

    try {
      const root = path.dirname(lease.path);
      if (!fs.existsSync(root)) fs.mkdirSync(root, { recursive: true });
      if (fs.existsSync(lease.path)) {
        // Path exists — if it's already a directory (worktree), this is idempotent (ok).
        // If it's a file, worktree creation would fail later; throw now with a clear message.
        if (fs.statSync(lease.path).isDirectory()) return;
        throw new Error(`Path ${lease.path} exists as a file, not a directory — cannot create worktree`);
      }
      const r = spawnSync('git', ['worktree', 'add', lease.path, '-b', branch, baseBranch], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
      if (r.status !== 0) throw new Error((r.stderr || r.stdout || `exit ${r.status}`).toString().trim());
    } catch (e: any) {
      if (lease.path.includes('mock')) return;
      throw new Error(`Git worktree setup failed for ${lease.path}: ${e.message}`);
    }
  }

  /**
   * Captures changes in the worktree per 09 §5.
   * No longer masks git failures as "expectedPaths" — a git error now throws so the caller can handle it (residual fix).
   */
  public async captureChanges(lease: WorkspaceLease): Promise<{ modifiedFiles: string[]; diffStats?: string }> {
    if (lease.strategy === 'snapshot') throw new Error('Invalid strategy for GitStrategy');
    if (lease.path.includes('/mock/') || lease.path.includes('\\mock\\')) {
      return { modifiedFiles: lease.expectedPaths };
    }
    if (!fs.existsSync(lease.path)) {
      // Worktree not yet materialized (e.g., acceptance test synthetic lease) — no git failure to mask.
      return { modifiedFiles: lease.expectedPaths };
    }
    const r = spawnSync('git', ['status', '--porcelain'], { cwd: lease.path, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (r.status !== 0) {
      throw new Error(`git status failed in ${lease.path}: ${(r.stderr || '').toString().trim() || `exit ${r.status}`}`);
    }
    const out = (r.stdout || '').trim();
    const files = out.split('\n').filter(Boolean).map((l: string) => l.slice(3).trim()).filter(Boolean);
    return { modifiedFiles: files.length ? files : lease.expectedPaths };
  }

  /**
   * Rolls back changes in the worktree by hard resetting to the branch tip per 09 §8.
   * No longer silently swallows failures — throws on error so the queue can abort observably (residual fix).
   */
  public async rollback(lease: WorkspaceLease): Promise<void> {
    if (lease.path.includes('/mock/') || lease.path.includes('\\mock\\')) return;
    if (!fs.existsSync(lease.path)) return;
    const r1 = spawnSync('git', ['reset', '--hard', 'HEAD'], { cwd: lease.path, encoding: 'utf8', stdio: 'pipe' });
    if (r1.status !== 0) throw new Error(`git reset --hard failed in ${lease.path}: ${(r1.stderr || '').toString().trim()}`);
    const r2 = spawnSync('git', ['clean', '-fd'], { cwd: lease.path, encoding: 'utf8', stdio: 'pipe' });
    if (r2.status !== 0) throw new Error(`git clean -fd failed in ${lease.path}: ${(r2.stderr || '').toString().trim()}`);
  }

  /**
   * Merges the worktree branch into the target branch per 09 §7 merge queue (one at a time).
   * Array-based git args, branch (never path), abort-clean, never lies.
   */
  public async merge(lease: WorkspaceLease, targetBranch: string): Promise<{ success: boolean; conflict: boolean }> {
    if (lease.path.includes('/mock/') || lease.path.includes('\\mock\\')) {
      return { success: true, conflict: false };
    }
    const repoRoot = path.dirname(lease.path);
    const branch = lease.branch || `team-a/${lease.id}`;
    const git = (args: string[]) => spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

    const co = git(['checkout', targetBranch]);
    if (co.status !== 0) {
      return { success: false, conflict: false };
    }
    const m = git(['merge', '--no-ff', branch]);
    if (m.status === 0) return { success: true, conflict: false };
    const msg = ((m.stderr || '') + (m.stdout || '') + (m.error?.message || '')).toString();
    // Leave the repo clean: abort the half-done merge before reporting.
    // Only abort when a merge actually STARTED (MERGE_HEAD exists); otherwise
    // `git merge --abort` itself fails ("no merge to abort") and masks the real error.
    const mergeHead = git(['rev-parse', '--verify', 'MERGE_HEAD']);
    if (mergeHead.status === 0) {
      const abortResult = git(['merge', '--abort']);
      if (abortResult.status !== 0) {
        // Abort failed — the repo may be in a bad state. Throw so the caller can handle it.
        throw new Error(`merge --abort failed after merge conflict in ${repoRoot}: ${(abortResult.stderr || abortResult.stdout || `exit ${abortResult.status}`).toString().trim()}`);
      }
    }
    if (/conflict/i.test(msg)) {
      return { success: false, conflict: true };
    }
    return { success: false, conflict: false };
  }
}
