import { RoomRenderer } from '../../src/engine/RoomRenderer';

describe('RoomRenderer — 19 §1 1,000-message scrollback <1s (04 §15)', () => {
  it('renders 1,000 messages with correct prefixes in <1s', () => {
    const messages: any[] = [];
    for (let i = 0; i < 1000; i++) {
      const type = i % 3 === 0 ? 'user' : i % 3 === 1 ? 'teammate' : 'system';
      messages.push({ sender_type: type, sender_id: type === 'teammate' ? 'tmate_backend' : type === 'system' ? 'system' : 'user', content: `message ${i} ` + 'x'.repeat(20) });
    }
    const t0 = Date.now();
    const out = RoomRenderer.render(messages);
    const duration = Date.now() - t0;
    expect(out).toContain('YOU >');
    expect(out).toContain('TMATE_BACKEND >');
    expect(out).toContain('SYSTEM >');
    expect(out.split('\n').length).toBe(1000);
    expect(duration).toBeLessThan(1000); // 19 §1 target
  });

  it('accessibility: labels not color alone', () => {
    const out = RoomRenderer.render([{ sender_type: 'teammate', sender_id: 'tmate_backend', content: 'hi' }]);
    expect(out).toContain('TMATE_BACKEND >');
  });

  it('strips terminal escape sequences from content (security)', () => {
    const malicious = [
      { sender_type: 'user' as const, sender_id: 'user', content: '\x1b[31mred text\x1b[0m normal' },
      { sender_type: 'teammate' as const, sender_id: 'tmate_a', content: '\x1b[1;32mbold green\x1b[0m' },
      { sender_type: 'system' as const, sender_id: 'system', content: 'no escapes here' },
      { sender_type: 'user' as const, sender_id: 'user', content: '\x1b[?25h\x1b[2J\x1b[1;1Hcursor+clear attack' },
    ];
    const out = RoomRenderer.render(malicious);
    expect(out).toContain('red text normal');
    expect(out).toContain('bold green');
    expect(out).toContain('no escapes here');
    expect(out).toContain('cursor+clear attack');
    // Verify no ESC bytes remain in output
    expect(out).not.toMatch(/\x1b/);
  });
});
