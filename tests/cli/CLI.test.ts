import { Doctor } from '../../src/cli/Doctor';
import { Wizard } from '../../src/cli/Wizard';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

describe('CLI', () => {
  it('Doctor outputs valid exact schema', () => {
    const report = Doctor.runChecks();

    // Spec requires exactly schema_version "1.0.0"
    expect(report.schema_version).toBe("1.0.0");

    // Check all required top level keys
    expect(report.ok).toBeDefined();
    expect(report.team_a_version).toBeDefined();
    expect(report.project_id).toBeDefined();
    expect(report.room).toBeDefined();
    expect(report.lock).toBeDefined();
    expect(report.git).toBeDefined();
    expect(report.adapters).toBeDefined();
    expect(report.secrets).toBeDefined();
    expect(report.journal).toBeDefined();
    expect(report.backups).toBeDefined();
    expect(report.cost).toBeDefined();
    expect(report.quarantine_count).toBeDefined();
    expect(report.orphaned_processes).toBeDefined();
    expect(report.reduced_safety_mode).toBeDefined();
    expect(report.pricing_table_age_days).toBeDefined();
    expect(report.findings).toBeDefined();
  });

  it('Wizard completes setup in a temp dir (never pollutes the package root)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-cli-unit-'));
    try {
      const result = Wizard.runSetup(tmp, false);
      expect(result.completed).toBe(true);
      expect(result.teammateCount).toBeGreaterThan(0);
      // team.json must land in the temp dir, not in process.cwd()
      expect(fs.existsSync(path.join(tmp, '.team-a', 'team.json'))).toBe(true);
      expect(fs.existsSync(path.join(process.cwd(), '.team-a', 'team.json'))).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
