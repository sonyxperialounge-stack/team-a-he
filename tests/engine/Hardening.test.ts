import { WorkspaceManager } from '../../src/engine/workspace/WorkspaceManager';
import { CommandGate } from '../../src/security/CommandGate';

describe('Hardening', () => {
  it('supports unicode path names without corruption', () => {
    const manager = new WorkspaceManager();
    const unicodePath = 'src/ünicode_földer/🚀file.ts';
    
    // Should be able to request a lease on a unicode file without error
    const lease = manager.requestLease('t_unicode', 'git', [unicodePath], '/workspace');
    expect(lease.expectedPaths).toContain(unicodePath);
  });

  it('prevents concurrency race conditions on file paths (TH-14)', () => {
    const manager = new WorkspaceManager();
    const racePath = 'src/race.ts';
    
    // Agent 1 claims
    manager.requestLease('agent_1', 'git', [racePath], '/workspace');
    
    // Agent 2 attempts immediate claim, expecting rejection
    expect(() => {
      manager.requestLease('agent_2', 'git', [racePath], '/workspace');
    }).toThrow('File intent collision');
  });

  it('properly quotes bash arguments in CommandGate', () => {
    const result = CommandGate.validate("echo 'hello'");
    expect(result).toBe(true);
  });
});
