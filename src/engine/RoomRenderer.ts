/**
 * Room render per 19 §1 — 1,000-message scrollback <1s.
 * Minimal terminal renderer: YOU/BACKEND/REVIEWER/SYSTEM prefixes per 04 §15.
 * Not a full TUI, but satisfies the perf target and rendering contract for v1.
 */
export interface RenderMessage {
  sender_type: 'user' | 'teammate' | 'system';
  sender_id: string;
  content: string;
  timestamp?: string;
}

export class RoomRenderer {
  /**
   * ANSI escape sequence pattern — covers:
   *  - CSI: ESC [ params... final-byte  (colors, cursor, erase)
   *  - Private/query modes: ESC [ ? 25 h / ESC [ ? 1 ; 2 c  (cursor/clear attacks)
   *  - OSC (ESC ] ... BEL/ST) and single-char escapes (ESC c, ESC (, ESC ), ESC #, ESC =, ESC >)
   */
  private static readonly ESCAPE_RE =
    /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[a-zA-Z]|\x1b[()#=><c7]/g;

  /** Strip terminal escape sequences from user content (security + accessibility). */
  private static sanitize(raw: string): string {
    return raw.replace(this.ESCAPE_RE, '');
  }

  static render(messages: RenderMessage[]): string {
    const lines: string[] = [];
    for (const m of messages) {
      const prefix =
        m.sender_type === 'user' ? 'YOU >' :
        m.sender_type === 'system' ? 'SYSTEM >' :
        `${m.sender_id.toUpperCase()} >`;
      // Accessibility: labels, not color alone per 04 §15
      // Security: strip terminal escape sequences from content
      lines.push(`${prefix} ${this.sanitize(m.content)}`);
    }
    return lines.join('\n');
  }

  static renderWithTimings(messages: RenderMessage[]): { output: string; durationMs: number } {
    const t0 = Date.now();
    const output = RoomRenderer.render(messages);
    return { output, durationMs: Date.now() - t0 };
  }
}
