import { WorkspaceLease, WorkspaceStrategy } from '../../domain/OtherEntities';
import * as path from 'path';
import { Environment } from '../../bootstrap/Environment';

export interface PreflightResult {
  gitAvailable: boolean;
  gitVersion: string;
  isDirty: boolean;
  hasUntracked: boolean;
  strategy: WorkspaceStrategy;
}

export class WorkspaceManager {
  private activeLeases: Map<string, WorkspaceLease> = new Map();

  /**
   * Performs preflight checks per 09 §3 to determine best workspace strategy.
   * Never discards user dirty changes. Uses real git detection via Environment.detectGit().
   * Never chosen silently - records mode per 09 §10.
   */
  public async preflight(forceSnapshot: boolean = false): Promise<PreflightResult> {
    const gitInfo = Environment.detectGit();
    const gitAvailable = gitInfo.present;
    const gitVersion = gitInfo.version || '0.0.0';
    const isGit230OrHigher = gitInfo.worktreesOk;

    let isDirty = false;
    let hasUntracked = false;
    if (gitAvailable) {
      try {
        const { execSync } = require('child_process');
        const status = execSync('git status --porcelain', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        if (status) {
          isDirty = status.split('\n').some((l: string) => l && !l.startsWith('??'));
          hasUntracked = status.split('\n').some((l: string) => l.startsWith('??'));
        }
      } catch {}
    }

    let strategy: WorkspaceStrategy = 'git';
    if (!gitAvailable || !isGit230OrHigher || forceSnapshot) {
      strategy = 'snapshot';
    }

    return {
      gitAvailable,
      gitVersion,
      isDirty,
      hasUntracked,
      strategy
    };
  }

  /**
   * Requests a lease for a task. Validates file intent overlap per 09 §4.
   * Mitigates TH-14 (two agents same file) and enforces snapshot serial writes.
   */
  public requestLease(taskId: string, strategy: WorkspaceStrategy, expectedPaths: string[], workspaceRoot: string): WorkspaceLease {
    // Check for collisions (TH-14 mitigation)
    for (const lease of this.activeLeases.values()) {
      if (lease.state === 'active') {
        if (strategy === 'snapshot' && lease.strategy === 'snapshot') {
          throw new Error('Concurrent write leases refused in snapshot mode');
        }

        const overlap = expectedPaths.some(p => lease.expectedPaths.includes(p));
        if (overlap) {
          throw new Error(`File intent collision on task ${taskId} with lease ${lease.id}`);
        }
      }
    }

    const lease: WorkspaceLease = {
      id: `lease_${taskId}`,
      schema_version: "1.0.0",
      state: 'active',
      path: strategy === 'git' 
        ? path.join(workspaceRoot, '.team-a-worktrees', `task-${taskId}`)
        : workspaceRoot,
      strategy,
      expectedPaths
    };

    this.activeLeases.set(lease.id, lease);
    return lease;
  }

  public releaseLease(leaseId: string): void {
    const lease = this.activeLeases.get(leaseId);
    if (lease) {
      lease.state = 'released';
    }
  }

  public getActiveLease(leaseId: string): WorkspaceLease | undefined {
    return this.activeLeases.get(leaseId);
  }
}
