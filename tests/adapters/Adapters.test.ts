import { FakeAdapter } from '../../src/adapters/FakeAdapter';
import { OpenCodeAdapter } from '../../src/adapters/OpenCodeAdapter';
import { APIAdapter } from '../../src/adapters/APIAdapter';
import { CLIAdapter } from '../../src/adapters/CLIAdapter';

describe('Adapters', () => {
  it('FakeAdapter normalizes simulated errors correctly', async () => {
    const fake = new FakeAdapter();
    
    // Simulate TIMEOUT
    fake.setConfig({ nextError: 'TIMEOUT' });
    const timeoutRes = await fake.send({ model: 'm1', contextPack: 'test', stream: false }) as any;
    expect(timeoutRes.ok).toBe(false);
    expect(timeoutRes.category).toBe('TIMEOUT');
    expect(timeoutRes.retryable).toBe(true);
    
    // Simulate AUTH
    fake.setConfig({ nextError: 'AUTH' });
    const authRes = await fake.send({ model: 'm1', contextPack: 'test', stream: false }) as any;
    expect(authRes.ok).toBe(false);
    expect(authRes.category).toBe('AUTH');
    expect(authRes.retryable).toBe(false);
  });

  it('All adapters return a valid identify struct', () => {
    expect(new OpenCodeAdapter().identify().adapterId).toBe('opencode');
    expect(new APIAdapter().identify().adapterId).toBe('api-http');
    expect(new CLIAdapter().identify().adapterId).toBe('cli-process');
  });

  it('All adapters have a READY health status', async () => {
    const openCodeHealth = await new OpenCodeAdapter().healthCheck();
    expect(openCodeHealth.state).toBe('READY');

    const apiHealth = await new APIAdapter().healthCheck();
    expect(apiHealth.state).toBe('READY');

    const cliHealth = await new CLIAdapter().healthCheck();
    expect(cliHealth.state).toBe('READY');
  });
});
