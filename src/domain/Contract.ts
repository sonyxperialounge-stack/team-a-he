import { Contract, ContractState } from './OtherEntities';

// 03 §7: proposed → frozen → superseded (linear; proposed → superseded is ILLEGAL)
const TRANSITIONS: Record<ContractState, ContractState[]> = {
  proposed: ['frozen'],
  frozen: ['superseded'],
  superseded: [],
};

export class ContractStateMachine {
  static canTransition(from: ContractState, to: ContractState): boolean {
    return (TRANSITIONS[from] || []).includes(to);
  }

  static assertTransition(from: ContractState, to: ContractState): void {
    if (!ContractStateMachine.canTransition(from, to)) {
      throw new Error(`Illegal contract transition ${from} -> ${to} per 03 §7 (proposed→frozen→superseded)`);
    }
  }

  /** Freeze a proposed contract — sets frozen_at + frozen_by_event per 11 §7.8, 03 §7 */
  static freeze(contract: Contract, eventId: string): Contract {
    ContractStateMachine.assertTransition(contract.state, 'frozen');
    if (!contract.participants || contract.participants.length < 1) {
      throw new Error('Contract freeze requires at least one participant per 07 §11');
    }
    contract.state = 'frozen';
    contract.frozen_at = new Date().toISOString();
    contract.frozen_by_event = eventId;
    return contract;
  }

  /** Supersede a frozen contract — creates new version that supersedes old */
  static supersede(oldContract: Contract, newContract: Contract): void {
    ContractStateMachine.assertTransition(oldContract.state, 'superseded');
    oldContract.state = 'superseded';
    newContract.supersedes = oldContract.id;
    // new contract starts as proposed, must be frozen separately
  }
}
