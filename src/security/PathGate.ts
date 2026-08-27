import * as fs from 'fs';
import * as path from 'path';

export class PathGate {
  /**
   * Validates a path to ensure it resides within the allowed lease root.
   * Mitigates TH-08 (path traversal, symlink out of bounds, UNC abuse).
   * AUDIT-001/F-015 fix: after the lexical check, symlinks are resolved with
   * fs.realpathSync (on the deepest existing ancestor) and re-checked, so a
   * symlink inside the lease pointing outside is rejected.
   */
  public static isPathWithinLease(targetPath: string, leaseRoot: string): boolean {
    if (!targetPath || !leaseRoot) return false;

    // Normalize paths to resolve '..' and '.'
    const normalizedTarget = path.normalize(targetPath);
    const normalizedRoot = path.normalize(leaseRoot);

    // Basic protection against UNC paths on Windows starting with \\
    if (normalizedTarget.startsWith('\\\\')) {
      return false;
    }

    // Check if the normalized target path starts with the normalized lease root
    // It's safer to use path.resolve to get absolute paths
    const absoluteRoot = path.resolve(normalizedRoot);
    const absoluteTarget = path.resolve(absoluteRoot, normalizedTarget);

    if (!PathGate.isWithin(absoluteTarget, absoluteRoot)) {
      return false;
    }

    // Symlink resolution: realpath the deepest existing ancestor of both sides,
    // re-append any not-yet-created tail, then re-check containment.
    const realRoot = PathGate.realpathExisting(absoluteRoot);
    const realTarget = PathGate.realpathExisting(absoluteTarget);
    return PathGate.isWithin(realTarget, realRoot);
  }

  /** Strict prefix check with a path-separator boundary (no /foo-bar vs /foo match). */
  private static isWithin(target: string, root: string): boolean {
    if (!target.startsWith(root)) return false;
    if (target.length > root.length) {
      const charAfterRoot = target.charAt(root.length);
      if (charAfterRoot !== path.sep && charAfterRoot !== '/' && charAfterRoot !== '\\') {
        return false;
      }
    }
    return true;
  }

  /** realpath the deepest existing ancestor; re-append any missing tail segments. */
  private static realpathExisting(p: string): string {
    let current = p;
    const tail: string[] = [];
    while (!fs.existsSync(current)) {
      tail.unshift(path.basename(current));
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
    let real: string;
    try {
      real = fs.realpathSync(current);
    } catch {
      return p;
    }
    return tail.length ? path.join(real, ...tail) : real;
  }
}
