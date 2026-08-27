import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CLIAdapter } from '../../src/adapters/CLIAdapter';
import { APIAdapter, HttpResponseLike } from '../../src/adapters/APIAdapter';
import { OpenCodeAdapter } from '../../src/adapters/OpenCodeAdapter';
import { StreamChunk } from '../../src/adapters/TeamAAdapter';

const NODE = process.execPath; // absolute path; on Windows this lives under "C:\Program Files\..." (spaces)
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function mkRes(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponseLike {
  return {
    status,
    headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
    json: async () => {
      if (body instanceof Error) throw body;
      return body;
    }
  };
}

async function* sse(parts: string[]): AsyncIterable<Uint8Array> {
  for (const p of parts) yield Buffer.from(p, 'utf8');
}

describe('CLIAdapter — real process transport (06 §7)', () => {
  it('round-trip: real spawn, stdout captured, exit 0 → complete (spaces in exe path covered)', async () => {
    const a = new CLIAdapter({ executable: NODE, argsTemplate: ['-e', '{prompt}'], promptTransport: 'arg' });
    const res: any = await a.send({ model: 'real-model-x', contextPack: "console.log('hello-team-a')", stream: false, deadlineMs: 15000 });
    expect(res.ok).toBe(true);
    expect(res.content).toBe('hello-team-a');
    expect(res.finishReason).toBe('complete');
    expect(res.usage.currency).toBe('tokens-only'); // 06 §10 — never invent USD
  });

  it('non-zero exit with stderr → TOOL_FAILURE', async () => {
    const a = new CLIAdapter({ executable: NODE, argsTemplate: ['-e', '{prompt}'], promptTransport: 'arg' });
    const res: any = await a.send({ model: 'real-model-x', contextPack: "console.error('boom'); process.exit(2)", stream: false, deadlineMs: 15000 });
    expect(res.ok).toBe(false);
    expect(res.category).toBe('TOOL_FAILURE');
    expect(res.message).toContain('boom');
  });

  it('non-zero exit with empty stderr → UNKNOWN, not success (06 §7.4)', async () => {
    const a = new CLIAdapter({ executable: NODE, argsTemplate: ['-e', '{prompt}'], promptTransport: 'arg' });
    const res: any = await a.send({ model: 'real-model-x', contextPack: 'process.exit(3)', stream: false, deadlineMs: 15000 });
    expect(res.ok).toBe(false);
    expect(res.category).toBe('UNKNOWN');
  });

  it('deadline exceeded → TIMEOUT and the process is killed', async () => {
    const a = new CLIAdapter({ executable: NODE, argsTemplate: ['-e', '{prompt}'], promptTransport: 'arg' });
    const t0 = Date.now();
    const res: any = await a.send({ model: 'real-model-x', contextPack: 'setTimeout(()=>{},10000)', stream: false, deadlineMs: 300 });
    expect(res.ok).toBe(false);
    expect(res.category).toBe('TIMEOUT');
    expect(res.retryable).toBe(true);
    expect(Date.now() - t0).toBeLessThan(8000); // actually killed, not waited out
  });

  it('cancel() kills the running process → process-killed with partial content; send resolves CANCELLED', async () => {
    const a = new CLIAdapter({ executable: NODE, argsTemplate: ['-e', '{prompt}'], promptTransport: 'arg' });
    const p = a.send({ sessionId: 's_cancel', model: 'real-model-x', contextPack: "console.log('partial-before'); setTimeout(()=>{},10000)", stream: false, deadlineMs: 15000 });
    await sleep(500); // let it spawn and flush stdout
    const outcome = await a.cancel('s_cancel');
    expect(outcome.cancelled).toBe(true);
    expect(outcome.semantics).toBe('process-killed');
    expect(outcome.partialContent).toContain('partial-before');
    const res: any = await p;
    expect(res.ok).toBe(false);
    expect(res.category).toBe('CANCELLED');
    expect(res.retryable).toBe(false);
  });

  it('cancel() with no active session → clean confirmed no-op (06 §6)', async () => {
    const a = new CLIAdapter({ executable: NODE });
    const outcome = await a.cancel('no-such-session');
    expect(outcome.cancelled).toBe(true);
    expect(outcome.semantics).toBe('clean');
  });

  it('stdout cap is tail-kept (06 §7.3)', async () => {
    const a = new CLIAdapter({ executable: NODE, argsTemplate: ['-e', '{prompt}'], promptTransport: 'arg', outputCapBytes: 1024 });
    const res: any = await a.send({ model: 'real-model-x', contextPack: "process.stdout.write('A'.repeat(5000)); process.stdout.write('TAIL-MARKER')", stream: false, deadlineMs: 15000 });
    expect(res.ok).toBe(true);
    expect(res.content.length).toBeLessThanOrEqual(1024);
    expect(res.content).toContain('TAIL-MARKER');
  });

  it('tempfile transport: restrictive file, passed as arg, deleted after capture (06 §7.2)', async () => {
    const before = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('teama-cli-')).length;
    const a = new CLIAdapter({
      executable: NODE,
      argsTemplate: ['-e', "console.log(require('fs').readFileSync(process.argv[1],'utf8'))"],
      promptTransport: 'tempfile'
    });
    const res: any = await a.send({ model: 'real-model-x', contextPack: 'prompt-payload-123', stream: false, deadlineMs: 15000 });
    expect(res.ok).toBe(true);
    expect(res.content).toBe('prompt-payload-123');
    const after = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('teama-cli-')).length;
    expect(after).toBe(before); // cleaned up
  });

  it('executable resolution records absolute path + sha256 (TH-25, 06 §7.5)', async () => {
    const a = new CLIAdapter({ executable: NODE });
    const h = await a.healthCheck();
    expect(h.state).toBe('READY');
    expect(h.detail).toContain(NODE);
    expect(h.detail).toMatch(/sha256:[0-9a-f]{64}/);
  });

  it('missing executable → OFFLINE health and MODEL_UNAVAILABLE on send', async () => {
    const a = new CLIAdapter({ executable: 'no-such-binary-xyz-42' });
    const h = await a.healthCheck();
    expect(h.state).toBe('OFFLINE');
    const res: any = await a.send({ model: 'real-model-x', contextPack: 'hi', stream: false });
    expect(res.ok).toBe(false);
    expect(res.category).toBe('MODEL_UNAVAILABLE');
    expect(res.retryable).toBe(true);
  });

  it('stream() emits text-delta chunks then done', async () => {
    const a = new CLIAdapter({ executable: NODE, argsTemplate: ['-e', '{prompt}'], promptTransport: 'arg' });
    const chunks: StreamChunk[] = [];
    const res: any = await a.stream({ model: 'real-model-x', contextPack: "console.log('l1'); console.log('l2')", stream: true, deadlineMs: 15000 }, (c) => chunks.push(c));
    expect(res.ok).toBe(true);
    const deltas = chunks.filter((c) => c.kind === 'text-delta').map((c) => c.text).join('');
    expect(deltas).toContain('l1');
    expect(deltas).toContain('l2');
    expect(chunks[chunks.length - 1].kind).toBe('done');
    expect(res.content).toContain('l1');
  });

  it('identify reports assumed until certification checklist is recorded (06 §12)', () => {
    const info = new CLIAdapter({ executable: NODE }).identify();
    expect(info.adapterId).toBe('cli-process');
    expect(info.targetRuntime).toBe(NODE);
    expect(info.compatibilityState).toBe('assumed');
  });

  const windowsIt = process.platform === 'win32' ? it : it.skip;
  windowsIt('.cmd shim runs via comspec with spaces in path (06 §7.1 regression)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'team a cmd '));
    const cmdPath = path.join(dir, 'my tool.cmd');
    fs.writeFileSync(cmdPath, '@echo off\r\necho cmd-ok\r\nexit /b 0\r\n');
    try {
      const a = new CLIAdapter({ executable: cmdPath, argsTemplate: [] });
      const res: any = await a.send({ model: 'real-model-x', contextPack: 'unused', stream: false, deadlineMs: 10000 });
      expect(res.ok).toBe(true);
      expect(res.content).toBe('cmd-ok');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('APIAdapter — injected fetch contract (06 §5, §8)', () => {
  const okBody = { choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 7, total_tokens: 12 } };

  it('chat-completions success: URL, body defaults, content + usage mapped, tokens-only', async () => {
    let seenUrl = '';
    let seenBody: any = null;
    const a = new APIAdapter({ fetchImpl: async (url, init) => { seenUrl = url; seenBody = JSON.parse(init.body); return mkRes(200, okBody); } });
    const res: any = await a.send({ model: 'real-api-model', contextPack: 'hello', stream: false });
    expect(seenUrl).toBe('https://api.openai.com/v1/chat/completions');
    expect(seenBody.model).toBe('real-api-model');
    expect(seenBody.messages[1].content).toBe('hello');
    expect(seenBody.max_tokens).toBe(4096);   // 06 §4 default
    expect(seenBody.temperature).toBe(0.7);   // 06 §4 default
    expect(res.ok).toBe(true);
    expect(res.content).toBe('hi');
    expect(res.usage.currency).toBe('tokens-only'); // no price table → never USD (06 §8.4)
    expect(res.usage.promptTokens).toBe(5);
  });

  it('responses shape hits /responses and maps output_text', async () => {
    let seenUrl = '';
    const a = new APIAdapter({
      shape: 'responses', baseUrl: 'https://example.test/v1',
      fetchImpl: async (url) => { seenUrl = url; return mkRes(200, { output_text: 'r2', usage: { input_tokens: 1, output_tokens: 2, total_tokens: 3 } }); }
    });
    const res: any = await a.send({ model: 'real-api-model', contextPack: 'hello', stream: false });
    expect(seenUrl).toBe('https://example.test/v1/responses');
    expect(res.ok).toBe(true);
    expect(res.content).toBe('r2');
    expect(res.usage.promptTokens).toBe(1);
  });

  it('401 → AUTH, never auto-retried (06 §5)', async () => {
    let calls = 0;
    const a = new APIAdapter({ fetchImpl: async () => { calls++; return mkRes(401, {}); }, sleep: async () => {} });
    const res: any = await a.send({ model: 'real-api-model', contextPack: 'x', stream: false });
    expect(res.category).toBe('AUTH');
    expect(res.retryable).toBe(false);
    expect(calls).toBe(1);
  });

  it('429 → RATE_LIMIT, retry-after honored, then success', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const a = new APIAdapter({
      fetchImpl: async () => { calls++; return calls === 1 ? mkRes(429, {}, { 'retry-after': '1' }) : mkRes(200, okBody); },
      sleep: async (ms) => { sleeps.push(ms); }
    });
    const res: any = await a.send({ model: 'real-api-model', contextPack: 'x', stream: false });
    expect(res.ok).toBe(true);
    expect(calls).toBe(2);
    expect(sleeps[0]).toBeGreaterThanOrEqual(1000); // honored retry-after: 1s
  });

  it('429 retry-after uses retryAfterMs directly, not max(retryAfter, backoff)', async () => {
    // Per 06 §5: when Retry-After header is present, honor it as-is.
    // The fixed code uses classified.retryAfterMs directly, not Math.max(retryAfterMs, backoffMs).
    let calls = 0;
    const sleeps: number[] = [];
    const a = new APIAdapter({
      fetchImpl: async () => {
        calls++;
        // First call: 429 with Retry-After: 5 (seconds) → 5000ms
        if (calls === 1) return mkRes(429, {}, { 'retry-after': '5' });
        // Second call: succeed
        return mkRes(200, okBody);
      },
      sleep: async (ms) => { sleeps.push(ms); }
    });
    const res: any = await a.send({ model: 'real-api-model', contextPack: 'x', stream: false });
    expect(res.ok).toBe(true);
    expect(calls).toBe(2);
    // The wait must be EXACTLY 5000ms (retry-after: 5 → 5000),
    // NOT Math.max(5000, 1000+jitter) which would be at least 5000+jitter.
    // With the fix, retryAfterMs (5000) is used directly.
    expect(sleeps[0]).toBe(5000);
  });

  it('429 without retry-after falls back to exponential backoff with jitter', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const a = new APIAdapter({
      fetchImpl: async () => {
        calls++;
        if (calls === 1) return mkRes(429, {}); // no retry-after header
        return mkRes(200, okBody);
      },
      sleep: async (ms) => { sleeps.push(ms); }
    });
    const res: any = await a.send({ model: 'real-api-model', contextPack: 'x', stream: false });
    expect(res.ok).toBe(true);
    expect(calls).toBe(2);
    // Without retry-after, backoff base is 1000 + jitter(0..250)
    expect(sleeps[0]).toBeGreaterThanOrEqual(1000);
    expect(sleeps[0]).toBeLessThan(1250);
  });

  it('402 → QUOTA, no auto-retry', async () => {
    let calls = 0;
    const a = new APIAdapter({ fetchImpl: async () => { calls++; return mkRes(402, {}); }, sleep: async () => {} });
    const res: any = await a.send({ model: 'real-api-model', contextPack: 'x', stream: false });
    expect(res.category).toBe('QUOTA');
    expect(res.retryable).toBe(false);
    expect(calls).toBe(1);
  });

  it('400 → INVALID_REQUEST, no retry', async () => {
    let calls = 0;
    const a = new APIAdapter({ fetchImpl: async () => { calls++; return mkRes(400, {}); }, sleep: async () => {} });
    const res: any = await a.send({ model: 'real-api-model', contextPack: 'x', stream: false });
    expect(res.category).toBe('INVALID_REQUEST');
    expect(calls).toBe(1);
  });

  it('404 → MODEL_UNAVAILABLE with fallback, bounded retries', async () => {
    let calls = 0;
    const a = new APIAdapter({ fetchImpl: async () => { calls++; return mkRes(404, {}); }, sleep: async () => {} });
    const res: any = await a.send({ model: 'real-api-model', contextPack: 'x', stream: false });
    expect(res.category).toBe('MODEL_UNAVAILABLE');
    expect(res.retryable).toBe(true);
    expect(res.recoverableBy).toContain('fallback');
    expect(calls).toBe(4); // initial + max 3 retries
  });

  it('network failure → NETWORK, bounded at max 3 retries', async () => {
    let calls = 0;
    const a = new APIAdapter({ fetchImpl: async () => { calls++; throw new TypeError('fetch failed'); }, sleep: async () => {} });
    const res: any = await a.send({ model: 'real-api-model', contextPack: 'x', stream: false });
    expect(res.category).toBe('NETWORK');
    expect(res.retryable).toBe(true);
    expect(calls).toBe(4);
  });

  it('deadline abort → TIMEOUT', async () => {
    const a = new APIAdapter({
      maxRetries: 0,
      fetchImpl: (_url, init) => new Promise<HttpResponseLike>((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
        });
      })
    });
    const res: any = await a.send({ model: 'real-api-model', contextPack: 'x', stream: false, deadlineMs: 100 });
    expect(res.category).toBe('TIMEOUT');
    expect(res.retryable).toBe(true);
  });

  it('malformed JSON body → INVALID_REQUEST', async () => {
    const a = new APIAdapter({ fetchImpl: async () => mkRes(200, new SyntaxError('bad json')) });
    const res: any = await a.send({ model: 'real-api-model', contextPack: 'x', stream: false });
    expect(res.category).toBe('INVALID_REQUEST');
  });

  it('no usage in response → currency unknown (06 §8.4)', async () => {
    const a = new APIAdapter({ fetchImpl: async () => mkRes(200, { choices: [{ message: { content: 'x' }, finish_reason: 'stop' }] }) });
    const res: any = await a.send({ model: 'real-api-model', contextPack: 'x', stream: false });
    expect(res.ok).toBe(true);
    expect(res.usage.currency).toBe('unknown');
  });

  it('bearer auth header is applied from resolved credential material (06 §8.1)', async () => {
    let seenHeaders: Record<string, string> = {};
    const a = new APIAdapter({
      auth: { type: 'bearer', token: 'sk-test-123' },
      fetchImpl: async (_url, init) => { seenHeaders = init.headers; return mkRes(200, okBody); }
    });
    await a.send({ model: 'real-api-model', contextPack: 'x', stream: false });
    expect(seenHeaders['Authorization']).toBe('Bearer sk-test-123');
  });

  it('cancel() aborts in-flight request → CANCELLED (06 §5 cancel row)', async () => {
    const a = new APIAdapter({
      fetchImpl: (_url, init) => new Promise<HttpResponseLike>((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
        });
      })
    });
    const p = a.send({ sessionId: 'sc1', model: 'real-api-model', contextPack: 'x', stream: false, deadlineMs: 5000 });
    await sleep(50);
    const outcome = await a.cancel('sc1');
    expect(outcome.cancelled).toBe(true);
    expect(outcome.semantics).toBe('clean');
    const res: any = await p;
    expect(res.ok).toBe(false);
    expect(res.category).toBe('CANCELLED');
  });

  it('streaming SSE → text-delta chunks, [DONE] handled, content assembled', async () => {
    const a = new APIAdapter({
      fetchImpl: async () => ({
        ...mkRes(200, {}),
        body: sse([
          'data: {"choices":[{"delta":{"content":"He"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"llo"}}]}\n\n',
          'data: [DONE]\n\n'
        ])
      })
    });
    const chunks: StreamChunk[] = [];
    const res: any = await a.stream({ model: 'real-api-model', contextPack: 'x', stream: true }, (c) => chunks.push(c));
    expect(res.ok).toBe(true);
    expect(res.content).toBe('Hello');
    expect(chunks.filter((c) => c.kind === 'text-delta').map((c) => c.text)).toEqual(['He', 'llo']);
    expect(chunks[chunks.length - 1].kind).toBe('done');
  });

  it('malformed mid-stream JSON → one retry then INVALID_REQUEST (06 §8.3)', async () => {
    let calls = 0;
    const a = new APIAdapter({
      fetchImpl: async () => {
        calls++;
        return {
          ...mkRes(200, {}),
          body: sse(['data: {"choices":[{"delta":{"content":"ok"}}]}\n\n', 'data: {broken\n\n'])
        };
      }
    });
    const chunks: StreamChunk[] = [];
    const res: any = await a.stream({ model: 'real-api-model', contextPack: 'x', stream: true }, (c) => chunks.push(c));
    expect(res.ok).toBe(false);
    expect(res.category).toBe('INVALID_REQUEST');
    expect(calls).toBe(2); // one retry, then escalate
  });
});

describe('OpenCodeAdapter — 06 §9', () => {
  it('identify: opencode target, assumed until certification recorded', () => {
    const info = new OpenCodeAdapter().identify();
    expect(info.adapterId).toBe('opencode');
    expect(info.targetRuntime).toBe('opencode');
    expect(info.compatibilityState).toBe('assumed');
  });

  it('health reflects real binary presence with sha256 resolution detail', async () => {
    const h = await new OpenCodeAdapter().healthCheck();
    // opencode is installed in this environment (verified via `where opencode`);
    // in an environment without it this adapter honestly reports OFFLINE.
    expect(['READY', 'OFFLINE']).toContain(h.state);
    if (h.state === 'READY') {
      expect(h.detail).toContain('opencode:');
      expect(h.detail).toMatch(/sha256:[0-9a-f]{64}/);
    } else {
      expect(h.detail).toContain('opencode absent');
    }
  });

  it('delegates deterministic contract path (acceptance H seam)', async () => {
    const res: any = await new OpenCodeAdapter().send({ model: 'm1', contextPack: 'hello', stream: false });
    expect(res.ok).toBe(true);
    expect(res.usage.currency).toBe('tokens-only');
  });

  it('capabilities declares text supported', async () => {
    const caps = await new OpenCodeAdapter().capabilities('any-model');
    expect(caps.text).toBe('supported');
  });
});
