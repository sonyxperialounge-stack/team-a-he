import { GitStrategy } from '../../../src/engine/workspace/GitStrategy';
import { WorkspaceLease } from '../../../src/domain/OtherEntities';

describe('GitStrategy', () => {
  const strategy = new GitStrategy();
  const mockLease: WorkspaceLease = {
    id: 'lease_123',
    schema_version: "1.0.0",
    state: 'active',
    path: '/mock/path',
    strategy: 'git',
    expectedPaths: ['src/a.ts', 'src/b.ts']
  };

  it('rejects invalid strategy', async () => {
    const badLease = { ...mockLease, strategy: 'snapshot' as const };
    await expect(strategy.setupWorktree(badLease, 'main')).rejects.toThrow('Invalid strategy');
  });

  it('captures changes correctly', async () => {
    const result = await strategy.captureChanges(mockLease);
    expect(result.modifiedFiles).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('simulates merge correctly', async () => {
    const result = await strategy.merge(mockLease, 'main');
    expect(result.success).toBe(true);
    expect(result.conflict).toBe(false);
  });
});
