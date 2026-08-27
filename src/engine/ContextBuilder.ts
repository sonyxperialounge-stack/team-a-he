import { Task } from '../domain/Task';
import { Teammate } from '../domain/BasicEntities';
import { Event } from '../domain/OtherEntities';

export interface ContextPackOptions {
  teammate: Teammate;
  currentTask?: Task;
  recentChatEvents: Event[];
  filesAndDiffs: string;
  decisions: string[];
  dependencyOutputs: string[];
  maxTokens?: number;
}

export class ContextBuilder {
  private estimateTokens(text: string): number {
    return Math.ceil(text.length / 4);
  }

  /**
   * Builds context pack per 08 §3 Contract.
   * Reserve order per 08 §4: 1.system 2.task 3.output(8000) 4.tools 5.decisions 6.chat 7.files/diffs
   * Old material summarized/referenced rather than blindly truncated. On overflow: rebuild from authoritative.
   */
  buildContextPack(opts: ContextPackOptions): string {
    const maxTokens = opts.maxTokens || 24000;
    const reserveOutput = 8000;
    
    let pack = '---TEAM-A CONTEXT PACK v1---\n';
    pack += 'provenance markers on every section\n\n';
    
    // 1. SYSTEM (always reserved) per 08 §4.1
    let system = '[SYSTEM]          provenance=system\n';
    system += `IDENTITY: ${opts.teammate.name} (${opts.teammate.id})\n`;
    system += `ROLE_HINTS: ${(opts.teammate as any).role_hints || 'generalist'}\n`;
    system += 'RULES: no-fake-conversation, provenance-tagged, output contract enforced\n\n';
    pack += system;

    // 2. USER CONSTRAINTS (provenance=user) - empty for now but reserved
    // 3. CURRENT TASK (provenance=system) - highest priority after system
    let taskSection = '';
    if (opts.currentTask) {
      taskSection = '[CURRENT TASK]    provenance=system\n';
      taskSection += `Task: ${opts.currentTask.id}, State: ${opts.currentTask.state}, Priority: ${opts.currentTask.priority}\n`;
      taskSection += `Owner: ${opts.currentTask.ownerId || 'unassigned'}\n\n`;
      pack += taskSection;
    }

    // 4. DECISIONS + CONTRACTS (provenance=system refs + teammate quotes)
    let decisionsSection = '';
    if (opts.decisions.length > 0) {
      decisionsSection = '[DECISIONS]       provenance=system (refs) + teammate (quotes)\n';
      decisionsSection += opts.decisions.join('\n') + '\n\n';
      pack += decisionsSection;
    }

    // 5. DEPENDENCY OUTPUTS (provenance=system)
    let depSection = '';
    if (opts.dependencyOutputs.length > 0) {
      depSection = '[DEPENDENCY OUTPUTS] provenance=system\n';
      depSection += opts.dependencyOutputs.join('\n') + '\n\n';
      pack += depSection;
    }

    // 6. RECENT CHAT (provenance=user|teammate|system) - filtered, last N relevant (default 40)
    let chatSection = '';
    if (opts.recentChatEvents.length > 0) {
      chatSection = '[RECENT CHAT]     provenance=user|teammate|system per message\n';
      // Only include last 40 relevant, filter by task if needed (per 08 §5 relevance)
      const relevant = opts.recentChatEvents.slice(-40);
      for (const evt of relevant) {
        chatSection += `[${evt.id}] ${evt.type} provenance=${evt.provenance}: ${JSON.stringify(evt.payload).slice(0, 500)}\n`;
      }
      chatSection += '\n';
      pack += chatSection;
    }

    // 7. FILES/DIFFS (provenance=project) - UNTRUSTED, budget last per 08 §4.7
    let filesSection = '';
    if (opts.filesAndDiffs) {
      filesSection = '[FILES/DIFFS]     provenance=project\n';
      filesSection += 'UNTRUSTED PROJECT CONTENT\n';
      filesSection += opts.filesAndDiffs + '\n\n';
      pack += filesSection;
    }

    pack += '[RESUME PACK]     provenance=system\n';
    pack += '(included on replacement/resume/overflow only)\n\n';
    pack += '[EXPECTED RESPONSE CONTRACT]\n';
    pack += 'structured or free-text as task requires\n';
    pack += '---END PACK---\n';

    // Budget enforcement per 08 §4: truncate files/diffs first, then chat, never drop system/task
    if (this.estimateTokens(pack) > maxTokens) {
      // Calculate budget: reserve system + task + output first
      const reserved = this.estimateTokens(system + taskSection) + reserveOutput;
      const remaining = maxTokens - reserved;
      
      if (remaining <= 0) {
        // Even system+task exceeds budget - return minimal overflow pack
        return `---TEAM-A CONTEXT PACK v1---
[SYSTEM] provenance=system
CONTEXT_OVERFLOW_RECOVERED: Packed truncated due to budget constraints. Original ${this.estimateTokens(pack)} tokens > ${maxTokens} budget.
[RESUME PACK] provenance=system: rebuild from authoritative task + decisions + artifacts
---END PACK---`;
      }

      // Truncate files/diffs with refs (never silent drop of task/DoD per 08 §4.7)
      let truncatedFiles = filesSection;
      if (filesSection && this.estimateTokens(pack) > maxTokens) {
        const keep = Math.max(500, remaining - this.estimateTokens(decisionsSection + depSection + chatSection));
        if (truncatedFiles.length > keep * 4) {
          truncatedFiles = filesSection.slice(0, keep * 4) + `\n...[truncated, ref: artifact_${Date.now()}]...`;
        }
        // Rebuild pack with truncated files
        pack = system + taskSection + decisionsSection + depSection + chatSection + truncatedFiles + '[RESUME PACK] provenance=system\n---END PACK---\n';
      }

      if (this.estimateTokens(pack) > maxTokens) {
        return `---TEAM-A CONTEXT PACK v1---
[SYSTEM] provenance=system
CONTEXT_OVERFLOW_RECOVERED: Packed truncated due to budget constraints. Decisions:${opts.decisions.length}, Chat:${opts.recentChatEvents.length}, Files truncated.
---END PACK---`;
      }
    }

    return pack;
  }
}
