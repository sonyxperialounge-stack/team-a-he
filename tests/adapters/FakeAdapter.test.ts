import { FakeAdapter } from '../../src/adapters/FakeAdapter';

describe('FakeAdapter', () => {
  it('identifies itself correctly', () => {
    const adapter = new FakeAdapter();
    const info = adapter.identify();
    expect(info.adapterId).toBe('fake-adapter');
    expect(info.compatibilityState).toBe('verified');
  });

  it('handles normal send requests', async () => {
    const adapter = new FakeAdapter();
    const sessionId = await adapter.startSession({ teammateId: 'tmate_1', model: 'fake-model-1' });
    
    const result = await adapter.send({
      sessionId,
      model: 'fake-model-1',
      contextPack: 'hello',
      stream: false
    });

    if (result.ok === false) {
      fail('Expected success');
    }
    
    expect(result.ok).toBe(true);
    expect(result.finishReason).toBe('complete');
  });

  it('simulates specific errors deterministically', async () => {
    const adapter = new FakeAdapter({ nextError: 'RATE_LIMIT' });
    
    const result = await adapter.send({
      model: 'fake-model-1',
      contextPack: 'test error',
      stream: false
    });

    if (result.ok === true) {
      fail('Expected error');
    }

    expect(result.ok).toBe(false);
    expect(result.category).toBe('RATE_LIMIT');
    expect(result.retryable).toBe(true);
  });

  it('stream() consumes nextError just like send() does', async () => {
    const adapter = new FakeAdapter({ nextError: 'RATE_LIMIT' });
    const chunks: any[] = [];

    // First stream call should return the error
    const errResult = await adapter.stream(
      { model: 'fake-model-1', contextPack: 'test', stream: true },
      (c) => chunks.push(c)
    );

    expect(errResult.ok).toBe(false);
    if (errResult.ok === false) {
      expect(errResult.category).toBe('RATE_LIMIT');
      expect(errResult.retryable).toBe(true);
    }

    // Verify no chunks were emitted on error
    expect(chunks.length).toBe(0);

    // Second stream call should succeed (error was consumed)
    const okResult = await adapter.stream(
      { model: 'fake-model-1', contextPack: 'test', stream: true },
      (c) => chunks.push(c)
    );

    expect(okResult.ok).toBe(true);
    // Chunks should include text-delta and done
    expect(chunks.some((c) => c.kind === 'text-delta')).toBe(true);
    expect(chunks.some((c) => c.kind === 'done')).toBe(true);
  });

  it('simulates cancellation correctly', async () => {
    const adapter = new FakeAdapter({ cancellationSemantics: 'partial-kept' });
    const sessionId = await adapter.startSession({ teammateId: 'tmate_1', model: 'fake-model-1' });
    
    const cancelOutcome = await adapter.cancel(sessionId);
    
    expect(cancelOutcome.cancelled).toBe(true);
    expect(cancelOutcome.semantics).toBe('partial-kept');
    expect(cancelOutcome.partialContent).toBeDefined();

    // After cancellation, send should return CANCELLED error
    const result = await adapter.send({
      sessionId,
      model: 'fake-model-1',
      contextPack: 'test cancel',
      stream: false
    });

    if (result.ok === true) {
      fail('Expected error');
    }

    expect(result.category).toBe('CANCELLED');
  });
});
