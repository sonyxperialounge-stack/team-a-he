import { TaskState } from './Task';

const taskTransitions: Record<TaskState, TaskState[]> = {
  DRAFT: ['READY', 'CANCELLED'],
  READY: ['ASSIGNED', 'CANCELLED'],
  ASSIGNED: ['RUNNABLE', 'BLOCKED', 'CANCELLED'],
  RUNNABLE: ['RUNNING', 'BLOCKED', 'PAUSED', 'CANCELLED'],
  RUNNING: ['AWAITING_REVIEW', 'BLOCKED', 'PAUSED', 'FAILED', 'CANCELLED'],
  PAUSED: ['RUNNING', 'RUNNABLE', 'BLOCKED', 'CANCELLED'],
  BLOCKED: ['RUNNABLE', 'ASSIGNED', 'FAILED', 'CANCELLED'],
  AWAITING_REVIEW: ['REWORK', 'AWAITING_APPROVAL', 'MERGE_READY', 'FAILED', 'CANCELLED'],
  REWORK: ['ASSIGNED', 'RUNNABLE', 'CANCELLED'],
  AWAITING_APPROVAL: ['MERGE_READY', 'BLOCKED', 'REWORK', 'CANCELLED'],
  MERGE_READY: ['MERGING', 'CANCELLED'],
  MERGING: ['COMPLETED', 'MERGE_READY', 'BLOCKED', 'FAILED', 'CANCELLED'],
  FAILED: ['ASSIGNED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: []
};

export class TaskStateMachine {
  static canTransition(from: TaskState, to: TaskState): boolean {
    return taskTransitions[from]?.includes(to) ?? false;
  }
}
