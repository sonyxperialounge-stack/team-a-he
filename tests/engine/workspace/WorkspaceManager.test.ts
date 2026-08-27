import { WorkspaceManager } from '../../../src/engine/workspace/WorkspaceManager';

describe('WorkspaceManager', () => {
  it('determines the correct strategy in preflight', async () => {
    const manager = new WorkspaceManager();
    const result = await manager.preflight();
    // Default mock is git available and >= 2.30
    expect(result.strategy).toBe('git');

    const forcedSnapshotResult = await manager.preflight(true);
    expect(forcedSnapshotResult.strategy).toBe('snapshot');
  });

  it('allows non-overlapping leases', () => {
    const manager = new WorkspaceManager();
    
    const lease1 = manager.requestLease('t1', 'git', ['src/file1.ts'], '/workspace');
    expect(lease1.state).toBe('active');

    const lease2 = manager.requestLease('t2', 'git', ['src/file2.ts'], '/workspace');
    expect(lease2.state).toBe('active');
  });

  it('rejects overlapping file intents (TH-14 mitigation)', () => {
    const manager = new WorkspaceManager();
    
    manager.requestLease('t1', 'git', ['src/file1.ts', 'src/common.ts'], '/workspace');
    
    expect(() => {
      manager.requestLease('t2', 'git', ['src/file2.ts', 'src/common.ts'], '/workspace');
    }).toThrow('File intent collision');
  });

  it('rejects concurrent write leases in snapshot mode', () => {
    const manager = new WorkspaceManager();
    
    manager.requestLease('t1', 'snapshot', ['src/file1.ts'], '/workspace');
    
    expect(() => {
      // Even if files don't overlap, snapshot mode enforces max 1 concurrent writer
      manager.requestLease('t2', 'snapshot', ['src/file2.ts'], '/workspace');
    }).toThrow('Concurrent write leases refused in snapshot mode');
  });

  it('can release leases', () => {
    const manager = new WorkspaceManager();
    const lease1 = manager.requestLease('t1', 'git', ['src/file1.ts'], '/workspace');
    expect(lease1.state).toBe('active');

    manager.releaseLease(lease1.id);
    expect(manager.getActiveLease(lease1.id)?.state).toBe('released');

    // After release, another task can lease the same file
    const lease2 = manager.requestLease('t2', 'git', ['src/file1.ts'], '/workspace');
    expect(lease2.state).toBe('active');
  });
});
