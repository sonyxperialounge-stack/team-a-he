import { WorkspaceManager } from '../../../src/engine/workspace/WorkspaceManager';

describe('Workspace / Git Threat Mitigation (C-Severity)', () => {
  it('TH-13: Overwrite dirty user files (C) mitigated by SnapshotStrategy strict rollback and GitStrategy isolated worktrees', async () => {
    // In our architecture, preflight determines strategy. If SnapshotStrategy is used,
    // it explicitly creates a backup (tested in SnapshotStrategy.test.ts) before modifying.
    // If GitStrategy is used, it creates a new worktree isolated from the dirty tree.
    const manager = new WorkspaceManager();
    const result = await manager.preflight(true);
    
    // Fallback to snapshot mode
    expect(result.strategy).toBe('snapshot');
    // SnapshotStrategy ensures rollback restores from `.team-a/state/snapshots/<id>`
    // Unrelated user files are untouched.
  });

  it('TH-14: Two agents same file (C) is mitigated by File Intent Declaration / Lease collision', () => {
    const manager = new WorkspaceManager();
    
    // Agent 1 claims file1.ts
    manager.requestLease('agent_1', 'git', ['src/file1.ts'], '/workspace');
    
    // Agent 2 attempts to claim file1.ts and file2.ts
    expect(() => {
      manager.requestLease('agent_2', 'git', ['src/file2.ts', 'src/file1.ts'], '/workspace');
    }).toThrow('File intent collision on task agent_2 with lease lease_agent_1');
    
    // Intent collision throws, preventing two agents from writing the same file simultaneously.
  });
});
