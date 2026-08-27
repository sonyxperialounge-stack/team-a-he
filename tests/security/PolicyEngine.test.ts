import { PolicyEngine, EvaluationContext } from '../../src/security/PolicyEngine';
import { Teammate } from '../../src/domain/BasicEntities';
import { Task } from '../../src/domain/Task';

describe('PolicyEngine', () => {
  const engine = new PolicyEngine();
  const mockTask: Task = { id: 'task_1', title: 'mock', state: 'DRAFT', description: '' } as any;

  const createActor = (profile: string, health: Teammate['health'] = 'READY'): Teammate => ({
    id: 'tmate_1',
    schema_version: "1.0.0",
    name: 'Agent',
    capabilities: [{ name: 'profile', description: profile }],
    health
  });

  it('denies action if actor is DISABLED', () => {
    const actor = createActor('coding', 'DISABLED');
    const result = engine.evaluate({
      actor,
      permissionClass: 'project_read',
      action: 'read',
      task: mockTask
    });
    expect(result).toBe('deny');
  });

  it('denies write for review-only profile (TH-10)', () => {
    const actor = createActor('review-only');
    const result = engine.evaluate({
      actor,
      permissionClass: 'project_write',
      action: 'write',
      task: mockTask
    });
    expect(result).toBe('deny');
  });

  it('allows read for review-only profile', () => {
    const actor = createActor('review-only');
    const result = engine.evaluate({
      actor,
      permissionClass: 'project_read',
      action: 'read',
      task: mockTask
    });
    expect(result).toBe('allow');
  });

  it('denies destructive commands for coding profile', () => {
    const actor = createActor('coding');
    const result = engine.evaluate({
      actor,
      permissionClass: 'shell_safe',
      action: 'exec',
      command: 'rm -rf /some/path',
      task: mockTask
    });
    expect(result).toBe('deny');
  });

  it('requires approval for destructive commands for release profile', () => {
    const actor = createActor('release');
    const result = engine.evaluate({
      actor,
      permissionClass: 'shell_safe',
      action: 'exec',
      command: 'rm -rf /some/path',
      task: mockTask
    });
    expect(result).toBe('APPROVAL_REQUESTED');
  });
});
