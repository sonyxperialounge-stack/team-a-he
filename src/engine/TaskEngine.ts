import { Task } from '../domain/Task';
import { Contract } from '../domain/OtherEntities';

export class TaskEngine {
  private tasks = new Map<string, Task>();
  private dependencies = new Map<string, Set<string>>(); // task_id -> set of task_ids it depends on
  private contracts = new Map<string, Contract>(); // contract_id -> Contract (07 §11)

  addTask(task: Task) {
    this.tasks.set(task.id, task);
    if (!this.dependencies.has(task.id)) {
      this.dependencies.set(task.id, new Set());
    }
  }

  addDependency(taskId: string, dependsOnId: string) {
    if (!this.tasks.has(taskId) || !this.tasks.has(dependsOnId)) {
      throw new Error('Both tasks must exist in the engine');
    }
    this.dependencies.get(taskId)!.add(dependsOnId);

    if (this.detectDeadlock()) {
      this.dependencies.get(taskId)!.delete(dependsOnId); // rollback
      throw new Error('Adding this dependency creates a deadlock (cycle)');
    }
  }

  detectDeadlock(): boolean {
    const visited = new Set<string>();
    const recStack = new Set<string>();

    const dfs = (nodeId: string): boolean => {
      if (recStack.has(nodeId)) return true;
      if (visited.has(nodeId)) return false;

      visited.add(nodeId);
      recStack.add(nodeId);

      const deps = this.dependencies.get(nodeId) || new Set();
      for (const dep of deps) {
        if (dfs(dep)) return true;
      }

      recStack.delete(nodeId);
      return false;
    };

    for (const taskId of this.tasks.keys()) {
      if (dfs(taskId)) return true;
    }
    return false;
  }

  assignTask(taskId: string, teammateId: string) {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error('Task not found');
    
    // Simplistic state transition to ASSIGNED
    if (task.state === 'READY' || task.state === 'BLOCKED' || task.state === 'DRAFT') {
      task.state = 'ASSIGNED';
      task.ownerId = teammateId;
    } else {
      throw new Error(`Cannot assign task in state ${task.state}`);
    }
  }

  handoffTask(taskId: string, newTeammateId: string) {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error('Task not found');
    if (task.state === 'COMPLETED' || task.state === 'CANCELLED') {
      throw new Error(`Cannot handoff task in terminal state ${task.state}`);
    }
    task.ownerId = newTeammateId;
    // status remains same or resets to ASSIGNED depending on logic, let's keep it simple
    if (task.state !== 'RUNNABLE' && task.state !== 'RUNNING') {
       task.state = 'ASSIGNED';
    }
  }

  // Contract-first (07 §11, FR-036): task with contract_ref runs only when contract is frozen
  addContract(contract: Contract): void {
    this.contracts.set(contract.id, contract);
  }

  getRunnableTasks(): Task[] {
    const runnable: Task[] = [];
    
    for (const [taskId, task] of this.tasks.entries()) {
      if (task.state === 'COMPLETED' || task.state === 'CANCELLED' || task.state === 'DRAFT') {
        continue;
      }

      // Contract-first gate: if task references a contract that is not yet frozen, it is blocked
      if (task.contract_ref) {
        const contract = this.contracts.get(task.contract_ref);
        if (contract && contract.state !== 'frozen') {
          if (task.state === 'ASSIGNED' || task.state === 'RUNNABLE') task.state = 'BLOCKED';
          continue;
        }
      }

      let allDepsCompleted = true;
      const deps = this.dependencies.get(taskId) || new Set();
      for (const dep of deps) {
        const depTask = this.tasks.get(dep);
        if (depTask?.state !== 'COMPLETED') {
          allDepsCompleted = false;
          break;
        }
      }

      if (allDepsCompleted) {
        // If ASSIGNED, BLOCKED, or already RUNNABLE, it is ready to run
        if (task.state === 'ASSIGNED' || task.state === 'BLOCKED') {
          task.state = 'RUNNABLE';
        }
        if (task.state === 'RUNNABLE' || task.state === 'RUNNING') {
          runnable.push(task);
        }
      } else {
        if (task.state === 'ASSIGNED' || task.state === 'RUNNABLE') {
          task.state = 'BLOCKED';
        }
      }
    }

    // Sort by Priority: P0 > P1 > P2 > P3
    runnable.sort((a, b) => a.priority.localeCompare(b.priority));
    return runnable;
  }
}
