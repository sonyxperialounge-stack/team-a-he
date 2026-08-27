import { TaskStateMachine } from '../../src/domain/TaskStateMachine';

describe('TaskStateMachine', () => {
  it('allows valid transitions', () => {
    expect(TaskStateMachine.canTransition('DRAFT', 'READY')).toBe(true);
    expect(TaskStateMachine.canTransition('RUNNING', 'AWAITING_REVIEW')).toBe(true);
    expect(TaskStateMachine.canTransition('AWAITING_REVIEW', 'REWORK')).toBe(true);
  });

  it('rejects invalid transitions', () => {
    expect(TaskStateMachine.canTransition('DRAFT', 'COMPLETED')).toBe(false);
    expect(TaskStateMachine.canTransition('COMPLETED', 'RUNNING')).toBe(false);
  });
});
