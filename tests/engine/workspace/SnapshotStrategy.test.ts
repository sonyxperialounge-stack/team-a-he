import { SnapshotStrategy } from '../../../src/engine/workspace/SnapshotStrategy';
import { WorkspaceLease } from '../../../src/domain/OtherEntities';

describe('SnapshotStrategy', () => {
  const strategy = new SnapshotStrategy();
  const mockLease: WorkspaceLease = {
    id: 'lease_456',
    schema_version: "1.0.0",
    state: 'active',
    path: '/mock/path',
    strategy: 'snapshot',
    expectedPaths: ['src/c.ts', 'src/d.ts']
  };

  it('rejects invalid strategy', async () => {
    const badLease = { ...mockLease, strategy: 'git' as const };
    await expect(strategy.createSnapshot(badLease)).rejects.toThrow('Invalid strategy');
  });

  it('simulates snapshot creation and change capture', async () => {
    await expect(strategy.createSnapshot(mockLease)).resolves.not.toThrow();
    
    const result = await strategy.captureChanges(mockLease);
    expect(result.modifiedFiles).toEqual(['src/c.ts', 'src/d.ts']);
  });

  it('simulates rollback', async () => {
    await expect(strategy.rollback(mockLease)).resolves.not.toThrow();
  });
});
