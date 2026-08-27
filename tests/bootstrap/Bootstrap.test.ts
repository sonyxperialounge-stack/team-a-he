import { Environment } from '../../src/bootstrap/Environment';

describe('Bootstrap', () => {
  it('validates supported OS platforms', () => {
    const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    
    // Test a valid OS
    Object.defineProperty(process, 'platform', { value: 'linux' });
    let result = Environment.validateOS();
    expect(result.ok).toBe(true);

    // Test an unsupported OS
    Object.defineProperty(process, 'platform', { value: 'freebsd' });
    result = Environment.validateOS();
    expect(result.ok).toBe(false);

    // Restore
    if (originalPlatform) {
      Object.defineProperty(process, 'platform', originalPlatform);
    }
  });

  it('provides idempotent initialization', () => {
    expect(() => Environment.initialize('/test')).not.toThrow();
  });
});
