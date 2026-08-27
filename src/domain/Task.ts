import { Entity } from './BasicEntities';

export type TaskState = 
  | 'DRAFT'
  | 'READY'
  | 'ASSIGNED'
  | 'RUNNABLE'
  | 'RUNNING'
  | 'PAUSED'
  | 'BLOCKED'
  | 'AWAITING_REVIEW'
  | 'REWORK'
  | 'AWAITING_APPROVAL'
  | 'MERGE_READY'
  | 'MERGING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export type TaskPriority = 'P0' | 'P1' | 'P2' | 'P3';

export interface Task extends Entity {
  id: `task_${string}`;
  state: TaskState;
  priority: TaskPriority;
  ownerId?: string;
  dependencies: string[];
  contract_ref?: string | null; // 11 §7.1, 07 §11 contract-first
}
