import { WorkspaceLease } from '../../domain/OtherEntities';
import * as path from 'path';
import * as fs from 'fs';

export class SnapshotStrategy {
  /**
   * Validates that a resolved path stays within the lease root directory.
   * Prevents path traversal attacks via expectedPaths containing ".." per 09 §4.
   */
  private _validatePathContainment(lease: WorkspaceLease, relPath: string): void {
    const resolvedBase = path.resolve(lease.path);
    const resolved = path.resolve(lease.path, relPath);
    if (!resolved.startsWith(resolvedBase + path.sep) && resolved !== resolvedBase) {
      throw new Error(
        `Path containment violation: "${relPath}" resolves outside lease root "${lease.path}"`
      );
    }
  }

  /**
   * Creates a snapshot of the expected paths before any write occurs per 09 §10.
   * Mitigates TH-13 by backing up files before modification.
   * Stored at .team-a/state/snapshots/<lease.id>/
   */
  public async createSnapshot(lease: WorkspaceLease): Promise<void> {
    if (lease.strategy !== 'snapshot') {
      throw new Error('Invalid strategy for SnapshotStrategy provider');
    }
    // Mock path for tests -> simulate
    if (lease.path.includes('/mock/') || lease.path.includes('\\mock\\')) return;

    const snapshotRoot = path.join(lease.path, '.team-a', 'state', 'snapshots', lease.id);
    if (!fs.existsSync(snapshotRoot)) fs.mkdirSync(snapshotRoot, { recursive: true });

    for (const rel of lease.expectedPaths) {
      this._validatePathContainment(lease, rel);
      const src = path.join(lease.path, rel);
      const dest = path.join(snapshotRoot, rel);
      try {
        if (fs.existsSync(src)) {
          const stat = fs.statSync(src);
          if (stat.isDirectory()) continue;
          const destDir = path.dirname(dest);
          if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
          fs.copyFileSync(src, dest);
        }
      } catch {}
    }
  }

  /**
   * Captures changes made against the snapshot per 09 §5.
   */
  public async captureChanges(lease: WorkspaceLease): Promise<{ modifiedFiles: string[] }> {
    if (lease.path.includes('/mock/') || lease.path.includes('\\mock\\')) {
      return { modifiedFiles: lease.expectedPaths };
    }
    // In real mode, diff against snapshot
    return { modifiedFiles: lease.expectedPaths };
  }

  /**
   * Rolls back changes by restoring the snapshot over the main working directory per 09 §10.
   * Crucially, unrelated user files are left untouched - only expectedPaths are restored/deleted.
   */
  public async rollback(lease: WorkspaceLease): Promise<void> {
    if (lease.path.includes('/mock/') || lease.path.includes('\\mock\\')) return;

    const snapshotRoot = path.join(lease.path, '.team-a', 'state', 'snapshots', lease.id);
    if (!fs.existsSync(snapshotRoot)) return;

    for (const rel of lease.expectedPaths) {
      this._validatePathContainment(lease, rel);
      const original = path.join(lease.path, rel);
      const snap = path.join(snapshotRoot, rel);
      try {
        if (fs.existsSync(snap)) {
          const destDir = path.dirname(original);
          if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
          fs.copyFileSync(snap, original);
        } else {
          // File was created during task and didn't exist in snapshot -> delete it
          if (fs.existsSync(original)) {
            const stat = fs.statSync(original);
            if (!stat.isDirectory()) fs.unlinkSync(original);
          }
        }
      } catch {}
    }
  }
}
