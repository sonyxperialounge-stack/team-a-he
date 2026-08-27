import { Contract } from '../../src/domain/OtherEntities';
import { ContractStateMachine } from '../../src/domain/Contract';

describe('Contract — state machine (03 §7, 11 §7.8) — FR-036', () => {
  const base = (): Contract => ({
    id: 'contract_test',
    schema_version: '1.0.0',
    state: 'proposed',
    title: 'Auth API contract',
    participants: ['task_a', 'task_b'],
    spec: { endpoints: [] },
    created_at: new Date().toISOString(),
  } as Contract);

  it('proposed → frozen is allowed, sets frozen_at + frozen_by_event', () => {
    const c = base();
    expect(ContractStateMachine.canTransition('proposed', 'frozen')).toBe(true);
    ContractStateMachine.freeze(c, 'evt_123');
    expect(c.state).toBe('frozen');
    expect(c.frozen_at).toBeDefined();
    expect(c.frozen_by_event).toBe('evt_123');
  });

  it('frozen → superseded is allowed, proposed → superseded is illegal', () => {
    expect(ContractStateMachine.canTransition('frozen', 'superseded')).toBe(true);
    expect(ContractStateMachine.canTransition('proposed', 'superseded')).toBe(false);
    const c = base();
    c.state = 'proposed';
    expect(() => ContractStateMachine.assertTransition('proposed', 'superseded')).toThrow('Illegal contract transition');
  });

  it('freeze requires participants per 07 §11', () => {
    const c = base();
    c.participants = [];
    expect(() => ContractStateMachine.freeze(c, 'evt_123')).toThrow('at least one participant');
  });

  it('supersede links new contract via supersedes', () => {
    const old = base();
    old.id = 'contract_old';
    ContractStateMachine.freeze(old, 'evt_1');
    const nw = base();
    nw.id = 'contract_new';
    ContractStateMachine.supersede(old, nw);
    expect(old.state).toBe('superseded');
    expect(nw.supersedes).toBe('contract_old');
    expect(nw.state).toBe('proposed');
  });

  it('superseded is terminal — no outgoing transitions', () => {
    expect(ContractStateMachine.canTransition('superseded', 'proposed')).toBe(false);
    expect(ContractStateMachine.canTransition('superseded', 'frozen')).toBe(false);
  });
});
