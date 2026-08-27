import { ReviewFinding } from '../domain/OtherEntities';
import { Task } from '../domain/Task';

export class ReviewPipeline {
  /**
   * Evaluates if a task is eligible for merging based on its review findings.
   * Mitigates merge of unverified code.
   */
  public static isMergeEligible(task: Task, findings: ReviewFinding[]): { eligible: boolean; reason?: string } {
    if (task.state !== 'COMPLETED') {
      return { eligible: false, reason: 'Task is not completed.' };
    }

    const blockingFindings = findings.filter(
      f => (f.state === 'open' || f.state === 'acknowledged') && (f.severity === 'critical' || f.severity === 'major')
    );

    if (blockingFindings.length > 0) {
      return { 
        eligible: false, 
        reason: `Task has ${blockingFindings.length} unresolved critical/major finding(s).` 
      };
    }

    return { eligible: true };
  }

  /**
   * Automatically transition findings if verification passes.
   */
  public static verifyFindings(findings: ReviewFinding[], verificationSuccess: boolean): void {
    if (verificationSuccess) {
      for (const finding of findings) {
        if (finding.state === 'open') {
          finding.state = 'fixed';
        }
      }
    }
  }
}
