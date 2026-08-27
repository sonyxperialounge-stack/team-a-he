import * as fs from 'fs';
import * as path from 'path';

export interface WizardResult {
  completed: boolean;
  teammateCount: number;
  teammates: Array<{ name: string; adapter: string; model: string; permissions: string }>;
  gitInitOptOut?: boolean;
  committableDecisionsOptOut?: boolean;
}

export class Wizard {
  /**
   * Interactive setup wizard per 12 §6.
   * Asks only what cannot be safely inferred. In non-interactive mode (tests), returns defaults.
   * Real implementation would use inquirer/prompts; this provides deterministic logic for engine completion.
   */
  public static runSetup(projectRoot: string = process.cwd(), interactive: boolean = false): WizardResult {
    // Validate projectRoot exists
    if (!fs.existsSync(projectRoot)) {
      throw new Error(`Project root does not exist: ${projectRoot}`);
    }

    // Default teammates per 12 §6 example: Backend (coding), Frontend (coding), Reviewer (review-only)
    const teammates = [
      { name: 'Backend', adapter: 'opencode', model: 'deepseek-v4', permissions: 'coding' },
      { name: 'Frontend', adapter: 'cli', model: 'claude', permissions: 'coding' },
      { name: 'Reviewer', adapter: 'api', model: 'gemini', permissions: 'review-only' },
    ];

    // Check existing team.json to avoid duplicating (idempotent per 13 §3)
    const teamJsonPath = path.join(projectRoot, '.team-a', 'team.json');
    if (fs.existsSync(teamJsonPath)) {
      try {
        const existing = JSON.parse(fs.readFileSync(teamJsonPath, 'utf8'));
        if (existing?.teammates?.length) {
          return { completed: true, teammateCount: existing.teammates.length, teammates: existing.teammates };
        }
      } catch {}
    }

    // In interactive mode, would prompt user; for now return defaults with validation
    // Credential method check per 12 §6: if missing, would ask
    // Git init check: if no .git, would ask whether to init
    const hasGit = fs.existsSync(path.join(projectRoot, '.git'));
    const gitInitOptOut = hasGit ? undefined : false; // default: offer to init if absent

    // AUDIT-001/F-017 fix: actually persist the generated team per 12 §6 / 11 §3.
    try {
      const teamADir = path.join(projectRoot, '.team-a');
      if (!fs.existsSync(teamADir)) fs.mkdirSync(teamADir, { recursive: true });
      const teamJson = {
        schema_version: '1.0.0',
        project_id: `proj_${Date.now().toString(36)}`,
        teammates,
        created_at: new Date().toISOString()
      };
      fs.writeFileSync(teamJsonPath, JSON.stringify(teamJson, null, 2));
    } catch {
      // A non-writable root fails the wizard honestly rather than pretending success.
      return { completed: false, teammateCount: 0, teammates: [], gitInitOptOut };
    }

    return {
      completed: true,
      teammateCount: teammates.length,
      teammates,
      gitInitOptOut,
      committableDecisionsOptOut: false, // default per ADR-006: yes committable
    };
  }

  public static validateTeammateCount(count: number): boolean {
    return count >= 1 && count <= 10; // v1 bounds per 05 §10
  }

  /**
   * Real interactive setup per 12 §6 — Node readline prompts, no external deps.
   * Asks: teammate count (1-10), then per teammate: name, adapter, model, permissions.
   * Validates each answer; re-prompts on invalid input. Persists team.json (idempotent).
   */
  public static async runSetupInteractive(projectRoot: string): Promise<WizardResult> {
    const readline = require('readline') as typeof import('readline');
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const q = (prompt: string): Promise<string> => new Promise(resolve => rl.question(prompt, resolve));

    const askValidated = async (prompt: string, validate: (v: string) => string | null): Promise<string> => {
      for (;;) {
        const answer = (await q(prompt)).trim();
        const err = validate(answer);
        if (!err) return answer;
        console.error(`  ✗ ${err}`);
      }
    };

    const adapters = ['opencode', 'cli', 'api'];
    const permissions = ['coding', 'review-only', 'release'];

    try {
      const countStr = await askValidated(
        'How many teammates? (1-10): ',
        v => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 10) return 'Enter a whole number between 1 and 10 (05 §10).'; return null; }
      );
      const teammateCount = Number(countStr);

      const teammates: Array<{ name: string; adapter: string; model: string; permissions: string }> = [];
      for (let i = 1; i <= teammateCount; i++) {
        console.log(`\n— Teammate ${i}/${teammateCount} —`);
        const name = await askValidated(`  Name: `, v => v.length >= 2 ? null : 'Name must be at least 2 characters.');
        const adapter = await askValidated(`  Adapter (${adapters.join('/')}): `, v => adapters.includes(v.toLowerCase()) ? null : `Must be one of: ${adapters.join(', ')}.`);
        const model = await askValidated(`  Model id (e.g. deepseek-v4): `, v => v.length >= 2 ? null : 'Model id must be at least 2 characters.');
        const perm = await askValidated(`  Permissions (${permissions.join('/')}): `, v => permissions.includes(v.toLowerCase()) ? null : `Must be one of: ${permissions.join(', ')}.`);
        teammates.push({ name, adapter: adapter.toLowerCase(), model, permissions: perm.toLowerCase() });
      }

      const teamJsonPath = path.join(projectRoot, '.team-a', 'team.json');
      const teamJson = {
        schema_version: '1.0.0',
        project_id: `proj_${Date.now().toString(36)}`,
        teammates,
        created_at: new Date().toISOString()
      };
      fs.writeFileSync(teamJsonPath, JSON.stringify(teamJson, null, 2));

      return {
        completed: true,
        teammateCount,
        teammates,
        gitInitOptOut: fs.existsSync(path.join(projectRoot, '.git')) ? undefined : false,
        committableDecisionsOptOut: false, // default per ADR-006: yes committable
      };
    } finally {
      rl.close();
    }
  }
}
