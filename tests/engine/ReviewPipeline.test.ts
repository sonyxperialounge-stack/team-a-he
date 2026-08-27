import { ReviewPipeline } from '../../src/engine/ReviewPipeline';
import { ReviewFinding } from '../../src/domain/OtherEntities';
import { Task } from '../../src/domain/Task';

describe('ReviewPipeline', () => {
  const mockTask: Task = { id: 'task_1', state: 'COMPLETED', title: '', description: '' } as any;

  it('blocks merge if there are open critical/major findings', () => {
    const findings: ReviewFinding[] = [
      { id: 'find_1', schema_version: "1.0.0", state: 'open', severity: 'critical' },
      { id: 'find_2', schema_version: "1.0.0", state: 'open', severity: 'minor' }
    ];

    const result = ReviewPipeline.isMergeEligible(mockTask, findings);
    expect(result.eligible).toBe(false);
    expect(result.reason).toContain('1 unresolved');
  });

  it('allows merge if findings are only minor/suggestion or fixed', () => {
    const findings: ReviewFinding[] = [
      { id: 'find_1', schema_version: "1.0.0", state: 'fixed', severity: 'critical' },
      { id: 'find_2', schema_version: "1.0.0", state: 'open', severity: 'minor' },
      { id: 'find_3', schema_version: "1.0.0", state: 'open', severity: 'suggestion' }
    ];

    const result = ReviewPipeline.isMergeEligible(mockTask, findings);
    expect(result.eligible).toBe(true);
  });

  it('blocks merge if critical/major findings are acknowledged but not fixed', () => {
    const findings: ReviewFinding[] = [
      { id: 'find_1', schema_version: "1.0.0", state: 'acknowledged', severity: 'critical' },
      { id: 'find_2', schema_version: "1.0.0", state: 'acknowledged', severity: 'major' },
    ];

    const result = ReviewPipeline.isMergeEligible(mockTask, findings);
    expect(result.eligible).toBe(false);
    expect(result.reason).toContain('2 unresolved');
  });

  it('allows merge if only minor/suggestion findings are acknowledged', () => {
    const findings: ReviewFinding[] = [
      { id: 'find_1', schema_version: "1.0.0", state: 'acknowledged', severity: 'minor' },
      { id: 'find_2', schema_version: "1.0.0", state: 'acknowledged', severity: 'suggestion' },
    ];

    const result = ReviewPipeline.isMergeEligible(mockTask, findings);
    expect(result.eligible).toBe(true);
  });

  it('verifyFindings transitions open findings to fixed on success', () => {
    const findings: ReviewFinding[] = [
      { id: 'find_1', schema_version: "1.0.0", state: 'open', severity: 'critical' },
      { id: 'find_2', schema_version: "1.0.0", state: 'acknowledged', severity: 'major' },
    ];

    ReviewPipeline.verifyFindings(findings, true);
    expect(findings[0].state).toBe('fixed'); // open → fixed
    expect(findings[1].state).toBe('acknowledged'); // acknowledged not touched by verifyFindings
  });

  it('verifyFindings does not change findings on failure', () => {
    const findings: ReviewFinding[] = [
      { id: 'find_1', schema_version: "1.0.0", state: 'open', severity: 'critical' },
    ];

    ReviewPipeline.verifyFindings(findings, false);
    expect(findings[0].state).toBe('open');
  });
});
