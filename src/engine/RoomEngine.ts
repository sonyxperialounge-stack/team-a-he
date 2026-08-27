import { Teammate } from '../domain/BasicEntities';

export interface MentionResolution {
  teammateId: string;
  span: [number, number];
  confidence: number;
}

// Canonical control phrases per 19 §8 — each must resolve with confidence 1.0 for intent + mentions
const CANONICAL_PHRASES: Array<{ phrase: string; intent: string }> = [
  { phrase: 'sab ruk jao', intent: 'stop-all' },
  { phrase: 'सब रुक जाओ', intent: 'stop-all' },
  { phrase: 'sab band karo', intent: 'stop-all' },
  { phrase: 'stop', intent: 'stop-all' },
  { phrase: 'continue karo', intent: 'resume' },
  { phrase: 'aage badho', intent: 'resume' },
  { phrase: 'resume', intent: 'resume' },
  { phrase: 'kya chal raha hai', intent: 'status' },
  { phrase: 'status dikhao', intent: 'status' },
  { phrase: 'last task rollback karo', intent: 'rollback' },
  { phrase: 'wapas le jao', intent: 'rollback' },
  { phrase: 'backend model change karo', intent: 'model-replace' },
];

const ROLE_HINTS: Record<string, string[]> = {
  backend: ['backend', 'api', 'backend team'],
  frontend: ['frontend', 'ui', 'frontend team'],
  reviewer: ['reviewer', 'review', 'qa'],
};

export function resolveMentions(text: string, teammates: Teammate[]): MentionResolution[] {
  const resolutions: MentionResolution[] = [];
  const lower = text.toLowerCase();
  const normalized = text.normalize('NFC');

  // Helper to avoid overlapping spans
  const isOverlapping = (start: number, end: number) => resolutions.some(r => Math.max(r.span[0], start) < Math.min(r.span[1], end));
  const add = (id: string, start: number, end: number, confidence: number) => {
    if (!isOverlapping(start, end)) resolutions.push({ teammateId: id, span: [start, end], confidence });
  };

  // Step 1: Slash commands — /teammate, /stop, etc. Confidence 1.0, stop processing mentions from phrase (but still extract)
  // Per 04 §5 step 1: slash commands map directly. We treat "/<name>" as mention 1.0
  const slashRegex = /\/([a-zA-Z0-9_-]+)/g;
  let m: RegExpExecArray | null;
  while ((m = slashRegex.exec(text)) !== null) {
    const token = m[1].toLowerCase();
    for (const tm of teammates) {
      const nameLower = tm.name.toLowerCase();
      const idLower = tm.id.toLowerCase();
      const aliasLower = (tm.alias || '').toLowerCase();
      if (token === nameLower || token === idLower || token === aliasLower || (tm.aliases || []).some(a => a.toLowerCase() === token)) {
        add(tm.id, m.index, m.index + m[0].length, 1.0);
      }
    }
    // Generic slash commands like /stop also count as intent, but not as teammate mention unless matched
  }

  // Step 1b: @all / sab / सब → scope all — broadcast to all teammates at 1.0 (same span, allowed to overlap for broadcast)
  const allTokens = ['@all', 'sab', 'सब'];
  for (const token of allTokens) {
    const idx = lower.indexOf(token.toLowerCase());
    if (idx !== -1) {
      for (const tm of teammates) {
        resolutions.push({ teammateId: tm.id, span: [idx, idx + token.length], confidence: 1.0 });
      }
      break;
    }
  }

  // Step 2: Explicit @id or @alias (case-insensitive) Confidence 1.0
  for (const tm of teammates) {
    const patterns = [tm.id, tm.name, tm.alias || '', ...(tm.aliases || [])].filter(Boolean) as string[];
    for (const pat of patterns) {
      const regex = new RegExp(`@${escapeRegex(pat)}`, 'gi');
      let match: RegExpExecArray | null;
      while ((match = regex.exec(text)) !== null) {
        add(tm.id, match.index, match.index + match[0].length, 1.0);
      }
    }
  }
  // Early return if we already have high-confidence explicit mentions? Per spec, step 1 says Stop after slash, but we already handled. For @ mentions we continue to allow other steps for remaining text, but 1.0 is max.

  // Step 3: Canonical control phrases (19 §9) Confidence 1.0 for intent; mentions extracted from phrase
  // We check if text contains any canonical phrase; if so, we extract mentioned teammates from that phrase context at 1.0
  for (const cp of CANONICAL_PHRASES) {
    const idx = lower.indexOf(cp.phrase.toLowerCase());
    if (idx !== -1) {
      // If phrase contains a teammate name/alias/model, extract at 1.0 (e.g., "[teammate] ko pause karo")
      // For generic stop-all without target, we already handled @all; for phrases with embedded names, the @ handling above already covers,
      // but we also scan for name inside phrase window
      for (const tm of teammates) {
        const nameInPhrase = cp.phrase.toLowerCase().includes(tm.name.toLowerCase());
        const aliasInPhrase = tm.alias ? cp.phrase.toLowerCase().includes(tm.alias.toLowerCase()) : false;
        if (nameInPhrase || aliasInPhrase) {
          add(tm.id, idx, idx + cp.phrase.length, 1.0);
        }
      }
      // For phrases like "[model] backend le lo" — assignment intent mentions backend role + model, we handle via role/model steps below but at higher confidence because canonical phrase
      // We don't break; multiple phrases could be present
    }
  }

  // Step 4: Display-name match (case-insensitive, Unicode NFC) Confidence 0.95
  for (const tm of teammates) {
    const regex = new RegExp(`\\b${escapeRegex(tm.name.normalize('NFC'))}\\b`, 'gi');
    let match: RegExpExecArray | null;
    while ((match = regex.exec(normalized)) !== null) {
      add(tm.id, match.index, match.index + match[0].length, 0.95);
    }
  }

  // Step 5: Alias match including Hinglish forms (team.json aliases) Confidence 0.9
  for (const tm of teammates) {
    const allAliases = [...(tm.aliases || []), tm.alias].filter(Boolean) as string[];
    for (const alias of allAliases) {
      const regex = new RegExp(`\\b${escapeRegex(alias)}\\b`, 'gi');
      let match: RegExpExecArray | null;
      while ((match = regex.exec(text)) !== null) {
        add(tm.id, match.index, match.index + match[0].length, 0.9);
      }
    }
    // Hinglish forms: backend → "backend wala", etc. are handled in role-hint step, but alias Hinglish like "be" also covered if alias includes it
  }

  // Step 6: Role-hint match ("backend wala", "reviewer") Confidence 0.85 if exactly one, 0.5 if many
  // Detect role hints in text
  const roleHits: Record<string, { teammates: Teammate[]; span: [number, number] | null }> = {};
  for (const [role, hints] of Object.entries(ROLE_HINTS)) {
    for (const hint of hints) {
      const regex = new RegExp(`\\b${escapeRegex(hint)}\\b`, 'gi');
      let match: RegExpExecArray | null;
      while ((match = regex.exec(text)) !== null) {
        // Find teammates with this role hint
        const matched = teammates.filter(tm => {
          const rh = (tm.roleHint || '').toLowerCase();
          const nameRole = tm.name.toLowerCase().includes(role);
          return rh === role || nameRole || (tm.aliases || []).some(a => a.toLowerCase() === role);
        });
        if (matched.length > 0) {
          if (!roleHits[role]) roleHits[role] = { teammates: matched, span: [match.index, match.index + match[0].length] };
          // Only first occurrence per role to avoid duplicates
          break;
        }
      }
    }
  }
  for (const hit of Object.values(roleHits)) {
    const conf = hit.teammates.length === 1 ? 0.85 : 0.5;
    for (const tm of hit.teammates) {
      if (hit.span) add(tm.id, hit.span[0], hit.span[1], conf);
    }
  }
  // Additional: "backend wala" phrase — give 0.85 if exactly one backend
  const walaRegex = /(\w+)\s+wala/gi;
  let wMatch: RegExpExecArray | null;
  while ((wMatch = walaRegex.exec(text)) !== null) {
    const role = wMatch[1].toLowerCase();
    if (ROLE_HINTS[role]) {
      const matched = teammates.filter(tm => (tm.roleHint || '').toLowerCase() === role || tm.name.toLowerCase().includes(role));
      const conf = matched.length === 1 ? 0.85 : 0.5;
      for (const tm of matched) add(tm.id, wMatch!.index, wMatch!.index + wMatch![0].length, conf);
    }
  }

  // Step 7: Model-id substring match Confidence 0.7 (confirm if critical)
  for (const tm of teammates) {
    const model = (tm as any).model as string | undefined;
    if (!model) continue;
    const modelLower = model.toLowerCase();
    // Check if text contains model substring (at least 3 chars)
    if (modelLower.length >= 3 && lower.includes(modelLower)) {
      const idx = lower.indexOf(modelLower);
      add(tm.id, idx, idx + modelLower.length, 0.7);
    } else {
      // Also check for substring of model (e.g., "model-part" from "model-v4")
      const parts = modelLower.split(/[-_\/]/);
      for (const part of parts) {
        if (part.length >= 3 && lower.includes(part)) {
          const idx = lower.indexOf(part);
          add(tm.id, idx, idx + part.length, 0.7);
          break;
        }
      }
    }
  }

  // Step 8: Unresolved — if no resolutions, caller should trigger director classification or confirm.
  // We return what we have; empty means unresolved per 04 §5 step 8.

  return resolutions;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface SpeakerScore {
  teammateId: string;
  score: number;
}

export function selectSpeaker(
  teammates: Teammate[],
  mentions: MentionResolution[],
  taskOwnerId?: string,
  threshold: number = 1.0
): string | null {
  const scores = new Map<string, number>();

  for (const teammate of teammates) {
    if (['DISABLED', 'OFFLINE', 'AUTH_FAILED', 'QUOTA_LIMITED'].includes(teammate.health)) {
      continue;
    }
    scores.set(teammate.id, 0);
  }

  // +3 Directly mentioned (use max confidence per teammate, but +3 regardless as per spec)
  for (const mention of mentions) {
    if (scores.has(mention.teammateId)) {
      scores.set(mention.teammateId, scores.get(mention.teammateId)! + 3);
    }
  }

  // +2 Owner of affected task
  if (taskOwnerId && scores.has(taskOwnerId)) {
    scores.set(taskOwnerId, scores.get(taskOwnerId)! + 2);
  }

  let highestScore = -Infinity;
  let selectedId: string | null = null;

  for (const [id, score] of Array.from(scores.entries())) {
    if (score >= threshold && score > highestScore) {
      highestScore = score;
      selectedId = id;
    }
  }

  return selectedId;
}
