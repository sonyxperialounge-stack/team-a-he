import { resolveMentions } from '../../src/engine/RoomEngine';
import { Teammate } from '../../src/domain/BasicEntities';

const teammates: Teammate[] = [
  { id: 'tmate_backend', name: 'Backend', alias: 'be', aliases: ['backend'], model: 'deepseek-v4', roleHint: 'backend', health: 'READY', schema_version: '1.0.0', capabilities: [] } as any,
  { id: 'tmate_frontend', name: 'Frontend', alias: 'fe', aliases: ['frontend'], model: 'claude-3', roleHint: 'frontend', health: 'READY', schema_version: '1.0.0', capabilities: [] } as any,
  { id: 'tmate_reviewer', name: 'Reviewer', alias: 'rev', aliases: ['reviewer'], model: 'gemini-pro', roleHint: 'reviewer', health: 'READY', schema_version: '1.0.0', capabilities: [] } as any,
];

describe('RoomEngine — 8-step mention (04 §5, 19 §8)', () => {
  it('slash command /Backend → 1.0', () => {
    const r = resolveMentions('/Backend please check', teammates);
    expect(r.some(x => x.teammateId === 'tmate_backend' && x.confidence === 1.0)).toBe(true);
  });

  it('@all / sab → all teammates 1.0', () => {
    const r = resolveMentions('sab ruk jao', teammates);
    expect(r.length).toBeGreaterThanOrEqual(3);
    expect(r.every(x => x.confidence === 1.0)).toBe(true);
  });

  it('canonical stop phrase + display name → 1.0 and 0.95', () => {
    const r1 = resolveMentions('sab ruk jao', teammates);
    expect(r1.some(x => x.confidence === 1.0)).toBe(true);
    const r2 = resolveMentions('Backend please review', teammates);
    expect(r2.some(x => x.teammateId === 'tmate_backend' && x.confidence === 0.95)).toBe(true);
  });

  it('alias Hinglish 0.9 and role-hint backend wala 0.85/0.95', () => {
    const r1 = resolveMentions('be ko do', teammates);
    expect(r1.some(x => x.teammateId === 'tmate_backend' && x.confidence === 0.9)).toBe(true);
    const r2 = resolveMentions('backend wala dekh lo', teammates);
    // "backend" matches display-name 0.95 before role-hint 0.85; either is valid per 04 §5 order, but must be >=0.85
    expect(r2.some(x => x.teammateId === 'tmate_backend' && x.confidence >= 0.85)).toBe(true);
  });

  it('model-id substring 0.7', () => {
    const r = resolveMentions('deepseek ko bolo', teammates);
    expect(r.some(x => x.teammateId === 'tmate_backend' && x.confidence === 0.7)).toBe(true);
  });

  it('role-hint ambiguous → 0.5 when multiple match', () => {
    const dup: Teammate[] = [
      { id: 'tmate_a', name: 'BackendA', roleHint: 'backend', health: 'READY', schema_version: '1.0.0', capabilities: [] } as any,
      { id: 'tmate_b', name: 'BackendB', roleHint: 'backend', health: 'READY', schema_version: '1.0.0', capabilities: [] } as any,
    ];
    const r = resolveMentions('backend wala', dup);
    expect(r.every(x => x.confidence === 0.5)).toBe(true);
  });

  it('short aliases "be"/"fe" do NOT trigger role-hint false positives (regression)', () => {
    // After fix: ROLE_HINTS no longer contains bare 'be'/'fe'; only 'backend team'/'frontend team'
    // The text "be kind" should NOT match the backend teammate via role-hint
    const r = resolveMentions('be kind to each other', teammates);
    // Should get NO backend mention from role-hint (only 'be' as alias could match, but
    // 'be' is no longer in ROLE_HINTS). The teammate alias is 'be' which resolves at 0.9.
    // We verify that the text "be kind" does NOT produce a 0.85 (role-hint) confidence hit.
    const roleHintHits = r.filter(x => x.confidence === 0.85 && x.teammateId === 'tmate_backend');
    expect(roleHintHits.length).toBe(0);
  });

  it('exact phrase "backend team" still resolves backend (display-name wins at 0.95 due to overlap)', () => {
    // "Backend" matches display-name at 0.95 (step 4) which overlaps with
    // "backend team" role-hint at 0.85 (step 6), so 0.95 wins via overlap guard.
    const r = resolveMentions('backend team dekh lo', teammates);
    expect(r.some(x => x.teammateId === 'tmate_backend' && x.confidence >= 0.85)).toBe(true);
  });
});
