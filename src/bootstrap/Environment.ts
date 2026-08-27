import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

export class Environment {
  /**
   * Validates the operating system environment per 13 §6 OS Matrix.
   * Required: win32 10+, linux glibc, darwin 12+
   */
  public static validateOS(): { ok: boolean; os: string; arch: string; nodeVersion: string } {
    const platform = process.platform;
    const arch = process.arch;
    const nodeVersion = process.version;
    if (['win32', 'linux', 'darwin'].includes(platform)) {
      return { ok: true, os: platform, arch, nodeVersion };
    }
    return { ok: false, os: platform, arch, nodeVersion };
  }

  public static getRAMGB(): number {
    return Math.round(os.totalmem() / (1024 * 1024 * 1024));
  }

  public static getDefaultConcurrency(): number {
    // ADR-005: 3 if RAM <8GB else 5
    return this.getRAMGB() < 8 ? 3 : 5;
  }

  /**
   * Idempotent initialization check per 13 §3.
   * Checks if .team-a exists (idempotent per 13 §3, initialize creates dirs)
   */
  public static isInitialized(projectRoot: string): boolean {
    const teamADir = path.join(projectRoot, '.team-a');
    if (fs.existsSync(teamADir)) return true;
    const teamAPath = path.join(projectRoot, '.team-a', 'project.json');
    const teamJsonPath = path.join(projectRoot, '.team-a', 'team.json');
    return fs.existsSync(teamAPath) || fs.existsSync(teamJsonPath);
  }

  /**
   * Prepares the `.team-a` folder structure per 11 §1 Layout.
   * Idempotent - running twice does not duplicate or destroy state.
   */
  public static initialize(projectRoot: string): void {
    const dirs = [
      '.team-a/state/backups',
      '.team-a/state/snapshots',
      '.team-a/state/quarantine',
      '.team-a/events',
      '.team-a/decisions',
      '.team-a/tasks',
      '.team-a/checkpoints',
      '.team-a/artifacts',
      '.team-a/logs',
      '.team-a/exports',
      '.team-a-worktrees',
    ];
    for (const dir of dirs) {
      const full = path.join(projectRoot, dir);
      if (!fs.existsSync(full)) {
        fs.mkdirSync(full, { recursive: true });
      }
    }
    // Create .team-a/.gitignore per 11 §1 if not exists
    const gitignorePath = path.join(projectRoot, '.team-a', '.gitignore');
    if (!fs.existsSync(gitignorePath)) {
      const content = `.team-a/state/\n.team-a/events/\n.team-a/checkpoints/\n.team-a/artifacts/\n.team-a/logs/\n.team-a/exports/\n.team-a/config.local.json\n.team-a/lock\n`;
      try { fs.writeFileSync(gitignorePath, content, { flag: 'wx' }); } catch {}
    }
  }

  /**
   * Detects Git availability and version per 13 §2 and 09 §3 Preflight.
   */
  public static detectGit(): { present: boolean; version: string | null; worktreesOk: boolean } {
    try {
      const { execSync } = require('child_process');
      const out = execSync('git --version', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      // git version 2.45.0
      const m = out.match(/(\d+)\.(\d+)\.(\d+)/);
      if (!m) return { present: true, version: out, worktreesOk: false };
      const major = parseInt(m[1], 10);
      const minor = parseInt(m[2], 10);
      const worktreesOk = major > 2 || (major === 2 && minor >= 30);
      return { present: true, version: `${m[1]}.${m[2]}.${m[3]}`, worktreesOk };
    } catch {
      return { present: false, version: null, worktreesOk: false };
    }
  }

  public static isNonLocalMount(projectRoot: string): boolean {
    // v1: check if .team-a is on network mount - heuristic via path prefix
    // Doctor warns if non-local per 13 §6, 19 §2
    const teamAPath = path.resolve(projectRoot, '.team-a');
    // Simple heuristic: UNC path on Windows
    if (teamAPath.startsWith('\\\\')) return true;
    return false;
  }
}
