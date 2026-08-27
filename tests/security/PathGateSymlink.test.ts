import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execSync } from 'child_process';
import { PathGate } from '../../src/security/PathGate';

/**
 * Symlink-escape tests for TH-08 — AUDIT-001/F-015 response.
 * Uses a real junction (Windows, no admin needed) or symlink (POSIX).
 */
describe('PathGate — symlink escape (TH-08)', () => {
  let outside: string;
  let lease: string;

  beforeEach(() => {
    outside = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-outside-'));
    lease = fs.mkdtempSync(path.join(os.tmpdir(), 'teama-lease-'));
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside-secret');
    fs.mkdirSync(path.join(lease, 'inner'));
  });
  afterEach(() => {
    fs.rmSync(outside, { recursive: true, force: true });
    fs.rmSync(lease, { recursive: true, force: true });
  });

  it('allows normal in-lease paths', () => {
    expect(PathGate.isPathWithinLease(path.join(lease, 'inner', 'file.txt'), lease)).toBe(true);
  });

  it('rejects lexical traversal (..)', () => {
    const escaped = path.join(lease, '..', path.basename(outside), 'secret.txt');
    expect(PathGate.isPathWithinLease(escaped, lease)).toBe(false);
  });

  it('rejects a symlink/junction inside the lease that points outside', () => {
    const link = path.join(lease, 'inner', 'escape');
    let linked = false;
    try {
      if (process.platform === 'win32') {
        execSync(`mklink /J "${link}" "${outside}"`, { stdio: 'pipe' }); // junction: no admin required
      } else {
        fs.symlinkSync(outside, link, 'dir');
      }
      linked = true;
    } catch {
      linked = false; // environment refuses link creation — cannot exercise this path here
    }
    if (!linked) {
      console.log('SKIP-BODY: could not create symlink/junction in this environment');
      return;
    }
    expect(PathGate.isPathWithinLease(path.join(link, 'secret.txt'), lease)).toBe(false);
  });
});
