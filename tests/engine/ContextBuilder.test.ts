import { ContextBuilder, ContextPackOptions } from '../../src/engine/ContextBuilder';
import { Teammate } from '../../src/domain/BasicEntities';
import { Event } from '../../src/domain/OtherEntities';
import { Task } from '../../src/domain/Task';

describe('ContextBuilder', () => {
  const mockTeammate: Teammate = {
    id: 'tmate_1',
    name: 'Backend Bot',
    capabilities: [],
    health: 'READY',
    schema_version: "1.0.0"
  };

  const mockTask: Task = {
    id: 'task_1',
    state: 'RUNNING',
    priority: 'P1',
    dependencies: [],
    schema_version: "1.0.0"
  };

  const mockEvent: Event = {
    id: 'evt_1',
    type: 'USER_MESSAGE',
    schema_version: "1.0.0",
    payload: {
      text: 'Fix the login bug',
      actor_type: 'user'
    },
    provenance: 'user'
  };

  it('builds a correctly formatted context pack', () => {
    const builder = new ContextBuilder();
    const opts: ContextPackOptions = {
      teammate: mockTeammate,
      currentTask: mockTask,
      recentChatEvents: [mockEvent],
      filesAndDiffs: 'file.ts content',
      decisions: ['dec_1: Use TS'],
      dependencyOutputs: ['task_0: setup complete'],
      maxTokens: 24000
    };

    const pack = builder.buildContextPack(opts);
    expect(pack).toContain('---TEAM-A CONTEXT PACK v1---');
    expect(pack).toContain('provenance=system');
    expect(pack).toContain('provenance=project');
    expect(pack).toContain('file.ts content');
    expect(pack).toContain('UNTRUSTED PROJECT CONTENT');
    expect(pack).toContain('---END PACK---');
  });

  it('compacts context when budget is exceeded', () => {
    const builder = new ContextBuilder();
    const opts: ContextPackOptions = {
      teammate: mockTeammate,
      recentChatEvents: [],
      filesAndDiffs: 'A'.repeat(50000), // very large file
      decisions: [],
      dependencyOutputs: [],
      maxTokens: 100 // tight budget
    };

    const pack = builder.buildContextPack(opts);
    expect(pack).toContain('CONTEXT_OVERFLOW_RECOVERED');
  });
});
