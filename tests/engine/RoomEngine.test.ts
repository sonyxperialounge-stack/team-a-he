import { resolveMentions, selectSpeaker } from '../../src/engine/RoomEngine';
import { Teammate } from '../../src/domain/BasicEntities';

describe('RoomEngine', () => {
  const teammates: Teammate[] = [
    { id: 'tmate_backend', name: 'Backend', capabilities: [], health: 'READY', schema_version: "1.0.0" },
    { id: 'tmate_reviewer', name: 'Reviewer', capabilities: [], health: 'READY', schema_version: "1.0.0" },
    { id: 'tmate_offline', name: 'OfflineBot', capabilities: [], health: 'OFFLINE', schema_version: "1.0.0" },
  ];

  it('resolves explicit mentions with 1.0 confidence', () => {
    const text = 'Hey @Backend, can you check this?';
    const mentions = resolveMentions(text, teammates);
    expect(mentions.length).toBe(1);
    expect(mentions[0].teammateId).toBe('tmate_backend');
    expect(mentions[0].confidence).toBe(1.0);
  });

  it('resolves plain text names with 0.95 confidence', () => {
    const text = 'I think Reviewer should see this.';
    const mentions = resolveMentions(text, teammates);
    expect(mentions.length).toBe(1);
    expect(mentions[0].teammateId).toBe('tmate_reviewer');
    expect(mentions[0].confidence).toBe(0.95);
  });

  it('selects speaker based on mention', () => {
    const mentions = [{ teammateId: 'tmate_backend', span: [0,0] as [number,number], confidence: 1.0 }];
    const speaker = selectSpeaker(teammates, mentions);
    expect(speaker).toBe('tmate_backend');
  });

  it('selects owner if no mentions', () => {
    const speaker = selectSpeaker(teammates, [], 'tmate_reviewer');
    expect(speaker).toBe('tmate_reviewer');
  });

  it('ignores offline teammates', () => {
    const mentions = [{ teammateId: 'tmate_offline', span: [0,0] as [number,number], confidence: 1.0 }];
    const speaker = selectSpeaker(teammates, mentions, 'tmate_offline');
    expect(speaker).toBeNull();
  });

  it('excludes QUOTA_LIMITED teammates from speaker selection', () => {
    const quotaLimited: Teammate[] = [
      { id: 'tmate_ql', name: 'QuotaBot', capabilities: [], health: 'QUOTA_LIMITED', schema_version: '1.0.0' },
      { id: 'tmate_ok', name: 'ReadyBot', capabilities: [], health: 'READY', schema_version: '1.0.0' },
    ];
    const mentions = [{ teammateId: 'tmate_ql', span: [0,0] as [number,number], confidence: 1.0 }];
    // Even though tmate_ql is mentioned, QUOTA_LIMITED means it can't produce output
    const speaker = selectSpeaker(quotaLimited, mentions);
    expect(speaker).toBeNull();
  });
});
