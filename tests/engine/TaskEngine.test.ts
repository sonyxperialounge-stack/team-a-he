import { TaskEngine } from '../../src/engine/TaskEngine';
import { Task } from '../../src/domain/Task';

describe('TaskEngine', () => {
  const createMockTask = (id: string, priority: 'P0'|'P1'|'P2'|'P3' = 'P2', state: Task['state'] = 'READY'): Task => ({
    id: id as `task_${string}`,
    state,
    priority,
    schema_version: "1.0.0",
    dependencies: [],
  });

  it('detects deadlocks and prevents cyclic dependencies', () => {
    const engine = new TaskEngine();
    engine.addTask(createMockTask('task_1'));
    engine.addTask(createMockTask('task_2'));
    engine.addTask(createMockTask('task_3'));

    engine.addDependency('task_1', 'task_2');
    engine.addDependency('task_2', 'task_3');
    
    expect(() => {
      engine.addDependency('task_3', 'task_1');
    }).toThrow('Adding this dependency creates a deadlock');
    
    expect(engine.detectDeadlock()).toBe(false); // Should have rolled back
  });

  it('assigns and handoffs tasks correctly', () => {
    const engine = new TaskEngine();
    const task = createMockTask('task_1');
    engine.addTask(task);

    engine.assignTask('task_1', 'tmate_1');
    expect(task.state).toBe('ASSIGNED');
    expect(task.ownerId).toBe('tmate_1');

    engine.handoffTask('task_1', 'tmate_2');
    expect(task.ownerId).toBe('tmate_2');
  });

  it('schedules runnable tasks based on dependencies and priorities', () => {
    const engine = new TaskEngine();
    const t1 = createMockTask('task_1', 'P2', 'ASSIGNED'); // no deps
    const t2 = createMockTask('task_2', 'P1', 'ASSIGNED'); // no deps, higher priority
    const t3 = createMockTask('task_3', 'P2', 'ASSIGNED'); // depends on t1
    
    engine.addTask(t1);
    engine.addTask(t2);
    engine.addTask(t3);
    engine.addDependency('task_3', 'task_1');

    let runnable = engine.getRunnableTasks();
    
    expect(runnable.length).toBe(2);
    expect(runnable[0].id).toBe('task_2'); // P1 first
    expect(runnable[1].id).toBe('task_1'); // P2 second
    expect(t3.state).toBe('BLOCKED'); // blocked by t1

    // Complete t1
    t1.state = 'COMPLETED';
    runnable = engine.getRunnableTasks();
    
    expect(runnable.length).toBe(2); 
    expect(runnable[0].id).toBe('task_2');
    expect(runnable[1].id).toBe('task_3'); // t3 is now runnable
    expect(t3.state).toBe('RUNNABLE');
  });

  it('blocks contract-first tasks until contract is frozen (FR-036)', () => {
    const engine = new TaskEngine();
    const contract: any = { id: 'contract_1', schema_version: '1.0.0', state: 'proposed', title: 'API', participants: ['task_1'], spec: {}, created_at: new Date().toISOString() };
    engine.addContract(contract);
    const t1 = { ...createMockTask('task_1', 'P1', 'ASSIGNED'), contract_ref: 'contract_1' } as Task;
    engine.addTask(t1);
    // Proposed → blocked, not runnable
    let runnable = engine.getRunnableTasks();
    expect(runnable.length).toBe(0);
    expect(t1.state).toBe('BLOCKED');
    // Freeze → runnable
    const { ContractStateMachine } = require('../../src/domain/Contract');
    ContractStateMachine.freeze(contract, 'evt_1');
    t1.state = 'ASSIGNED'; // simulate re-queue after freeze
    runnable = engine.getRunnableTasks();
    expect(runnable.length).toBe(1);
    expect(runnable[0].id).toBe('task_1');
  });

  it('automatically unblocks task after contract freeze without manual state reset', () => {
    const engine = new TaskEngine();
    const contract: any = { id: 'contract_2', schema_version: '1.0.0', state: 'proposed', title: 'Auth', participants: ['task_a'], spec: {}, created_at: new Date().toISOString() };
    engine.addContract(contract);
    const t1 = { ...createMockTask('task_a', 'P0', 'ASSIGNED'), contract_ref: 'contract_2' } as Task;
    engine.addTask(t1);

    // Initially blocked because contract is proposed
    let runnable = engine.getRunnableTasks();
    expect(runnable.length).toBe(0);
    expect(t1.state).toBe('BLOCKED');

    // Freeze the contract — no manual state reset
    const { ContractStateMachine } = require('../../src/domain/Contract');
    ContractStateMachine.freeze(contract, 'evt_2');

    // getRunnableTasks should automatically transition BLOCKED → RUNNABLE
    runnable = engine.getRunnableTasks();
    expect(runnable.length).toBe(1);
    expect(runnable[0].id).toBe('task_a');
    expect(runnable[0].state).toBe('RUNNABLE');
  });
});
