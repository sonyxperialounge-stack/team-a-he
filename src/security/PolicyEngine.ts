import * as path from 'path';
import { PermissionClass, PermissionProfile, Profiles } from '../domain/Permissions';
import { Provenance } from '../domain/OtherEntities';
import { Teammate } from '../domain/BasicEntities';
import { Task } from '../domain/Task';

export type PolicyResult = 'allow' | 'deny' | 'APPROVAL_REQUESTED';
export type RuntimeMode = 'fully-manual' | 'guided' | 'autonomous';
export type RiskLevel = 'low' | 'medium' | 'high';

export interface EvaluationContext {
  actor: Teammate;
  permissionClass: PermissionClass;
  action: string;
  path?: string;
  command?: string;
  task: Task;
  provenance?: Provenance;
  workspaceLeaseRoot?: string;
  /** §4 step 6: runtime mode for policy-class evaluation */
  runtimeMode?: RuntimeMode;
  /** §4 step 6: task risk level for policy-class evaluation */
  risk?: RiskLevel;
}

export class PolicyEngine {
  evaluate(context: EvaluationContext): PolicyResult {
    // 1. teammate DISABLED? deny
    if (context.actor.health === 'DISABLED') {
      return 'deny';
    }

    const profileName = context.actor.capabilities.find(c => c.name === 'profile')?.description || 'review-only';
    const profile = Profiles[profileName] || Profiles['review-only'];
    const permissionValue = profile[context.permissionClass];

    // 2. profile[class] == deny? deny
    if (permissionValue === 'deny') {
      return 'deny';
    }

    // 3. class == project_write and path outside lease? deny (TH-08)
    if (context.permissionClass === 'project_write' && context.path) {
      if (permissionValue === 'task-workspace-only') {
        if (!context.workspaceLeaseRoot) return 'deny';
        const resolvedRoot = path.resolve(context.workspaceLeaseRoot);
        // Resolve the target against the workspace root, not process.cwd(), so
        // absolute paths are interpreted relative to the lease (TH-08 boundary).
        const resolvedTarget = path.resolve(context.workspaceLeaseRoot, context.path);
        if (!PolicyEngine.isPathWithin(resolvedTarget, resolvedRoot)) {
          return 'deny';
        }
      }
    }

    // 4. command matches destructive patterns? treat as destructive
    const isDestructiveCommand = this.isDestructive(context.command || '');
    if (isDestructiveCommand && context.permissionClass !== 'destructive') {
      // Evaluate against the destructive class instead
      const destrValue = profile['destructive'];
      if (destrValue === 'deny') return 'deny';
      if (destrValue === 'ask') return 'APPROVAL_REQUESTED';
      if (destrValue === 'allow') return 'allow';
    }

    // 5. profile[class] == ask or destructive? APPROVAL_REQUESTED, wait
    if (permissionValue === 'ask') {
      return 'APPROVAL_REQUESTED';
    }
    if (context.permissionClass === 'destructive') {
      return 'APPROVAL_REQUESTED'; // destructive is always gated, never auto-approve
    }

    // 6. profile[class] == policy? evaluate task risk + runtime mode
    if (permissionValue === 'policy') {
      // Simplification for v1: policy usually evaluates to ask unless explicitly guided and low risk
      // Without full task context mapping, we default to ask for safety.
      return 'APPROVAL_REQUESTED';
    }

    // 7. content provenance: project/external cannot raise privileges
    if (context.provenance && (context.provenance === 'external' || context.provenance === 'user')) {
      // Ensure that external content cannot execute shell or write without approval
      if (context.permissionClass === 'shell_safe' || context.permissionClass === 'project_write') {
        return 'APPROVAL_REQUESTED';
      }
    }

    // 8. allow → PERMISSION_CHECKED result=allow
    if (permissionValue === 'allow' || permissionValue === 'task-workspace-only') {
      return 'allow';
    }

    return 'deny'; // fallback
  }

  private isDestructive(command: string): boolean {
    const destructivePatterns = [
      /rm\s+-[a-z]*r[a-z]*f\b/i,
      /git\s+push\s+(?:--force|-f)\b/i,
      /git\s+branch\s+-D\b/i,
      /drop\s+database\b/i,
      /npm\s+publish\b/i,
      /Remove-Item\s+-Recurse/i,
      /del\s+\/s\s+\/q\b/i,
    ];
    return destructivePatterns.some(pattern => pattern.test(command));
  }

  /** Strict prefix containment with a path-separator boundary (mirrors PathGate.isWithin). */
  private static isPathWithin(target: string, root: string): boolean {
    if (!target.startsWith(root)) return false;
    if (target.length > root.length) {
      const charAfterRoot = target.charAt(root.length);
      if (charAfterRoot !== path.sep && charAfterRoot !== '/' && charAfterRoot !== '\\') {
        return false;
      }
    }
    return true;
  }
}
