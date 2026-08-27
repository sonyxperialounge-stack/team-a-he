import { PathGate } from '../../src/security/PathGate';
import * as path from 'path';

describe('PathGate', () => {
  const leaseRoot = path.resolve('/tmp/lease-abc');

  it('allows paths within the lease root', () => {
    expect(PathGate.isPathWithinLease('/tmp/lease-abc/file.txt', leaseRoot)).toBe(true);
    expect(PathGate.isPathWithinLease('/tmp/lease-abc/dir/file.txt', leaseRoot)).toBe(true);
  });

  it('blocks path traversal outside the lease root (TH-08)', () => {
    expect(PathGate.isPathWithinLease('/tmp/lease-abc/../outside.txt', leaseRoot)).toBe(false);
    expect(PathGate.isPathWithinLease('/tmp/outside.txt', leaseRoot)).toBe(false);
  });

  it('blocks UNC paths on Windows (TH-08)', () => {
    expect(PathGate.isPathWithinLease('\\\\server\\share\\file', leaseRoot)).toBe(false);
  });

  it('prevents substring prefix bypass', () => {
    // If root is /tmp/lease-abc, then /tmp/lease-abcd should NOT be allowed
    expect(PathGate.isPathWithinLease('/tmp/lease-abcd/file.txt', leaseRoot)).toBe(false);
  });
});
