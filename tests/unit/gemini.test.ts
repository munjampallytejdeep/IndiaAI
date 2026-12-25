import { afterEach, describe, expect, it, vi } from 'vitest';
import { geminiInterpreter } from '../../apps/server/src/genie/gemini.ts';
import { ModelError } from '../../apps/server/src/genie/interpreter.ts';

/** Exercises the real SDK with a stubbed network. It says nothing about live model quality. */
const context = { city: 'Pune', diet: 'veg', allergens: ['peanut'], cart: [], clarifying: null };
const intent = {
  intent: 'order', query: 'dosa', cuisine: null, restaurant_name: null, quantity: null, max_total: 300, max_total_exclusive: true,
  max_eta_minutes: null, min_spice: null, max_spice: null, less_spicy: false, exclude_allergens: [], unknown_exclusions: [], diet: null, target: null,
};
const reply = (text: string) => new Response(JSON.stringify({
  candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }],
  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 5, totalTokenCount: 125 },
}), { status: 200, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

describe('Gemini adapter', () => {
  it('requests schema-bound JSON, keeps the key out of the URL and counts thinking tokens', async () => {
    const network = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => reply(JSON.stringify(intent)));
    vi.stubGlobal('fetch', network);
    const r = await geminiInterpreter('test-key', 'test-model').interpret('dosa under 300', context);
    expect(r).toEqual({ value: intent, usage: { calls: 1, input: 100, output: 25 } });
    const [url, init] = network.mock.calls[0]!;
    expect(String(url)).toContain('test-model:generateContent');
    expect(String(url)).not.toContain('test-key');
    const body = JSON.parse(String(init!.body)) as { generationConfig: Record<string, unknown> };
    expect(body.generationConfig).toMatchObject({ temperature: 0, responseMimeType: 'application/json', responseJsonSchema: { type: 'object' } });
  });
  it('retries malformed output once, then fails without inventing an intent', async () => {
    const network = vi.fn(async () => reply('{"intent":"place_order"}'));
    vi.stubGlobal('fetch', network);
    const failure = await geminiInterpreter('test-key', 'test-model').interpret('dosa', context).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ModelError);
    expect((failure as ModelError).usage).toEqual({ calls: 2, input: 200, output: 50 });
    expect(network).toHaveBeenCalledTimes(2);
  });
  it('reports missing configuration without calling out', async () => {
    const network = vi.fn();
    vi.stubGlobal('fetch', network);
    const g = geminiInterpreter(undefined, undefined);
    expect(g.ready).toBe(false);
    await expect(g.interpret('dosa', context)).rejects.toThrow('GEMINI_API_KEY');
    expect(network).not.toHaveBeenCalled();
  });
});
