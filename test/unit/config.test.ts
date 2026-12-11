import { describe, expect, it } from 'vitest';
import { MODELS, resolveBaseUrl } from '../../src/config/models';

describe('resolveBaseUrl', () => {
  it('resolves the global preset', () => {
    expect(resolveBaseUrl('global')).toBe('https://api.minimax.io/anthropic');
  });

  it('resolves the china preset', () => {
    expect(resolveBaseUrl('china')).toBe('https://api.minimaxi.com/anthropic');
  });

  it('prefers a custom url', () => {
    expect(resolveBaseUrl('auto', 'https://example.test/anthropic')).toBe('https://example.test/anthropic');
  });

  it('falls back to global for auto', () => {
    expect(resolveBaseUrl('auto')).toBe('https://api.minimax.io/anthropic');
  });
});

describe('MODELS', () => {
  it('exposes the flagship models', () => {
    expect(MODELS.map((m) => m.id)).toContain('MiniMax-M4');
    expect(MODELS.map((m) => m.id)).toContain('MiniMax-M3.1-Flash');
    expect(MODELS.map((m) => m.id)).toContain('MiniMax-M3');
  });

  it('marks effort support for M4 and M3.1-Flash only', () => {
    const m4 = MODELS.find((m) => m.id === 'MiniMax-M4');
    const flash = MODELS.find((m) => m.id === 'MiniMax-M3.1-Flash');
    const m3 = MODELS.find((m) => m.id === 'MiniMax-M3');
    expect(m4?.supportsEffort).toBe(true);
    expect(flash?.supportsEffort).toBe(true);
    expect(m3?.supportsEffort).toBe(false);
    expect(flash?.thinkingAlwaysOn).toBe(true);
  });

  it('keeps the thinking of M4 always on', () => {
    // The server refuses the request without the thinking of M4, the
    // catalog must not offer the depth as a switch of the thinking.
    const m4 = MODELS.find((m) => m.id === 'MiniMax-M4');
    expect(m4?.thinkingAlwaysOn).toBe(true);
  });

  it('marks the reasoning control per model', () => {
    const m4 = MODELS.find((m) => m.id === 'MiniMax-M4');
    const flash = MODELS.find((m) => m.id === 'MiniMax-M3.1-Flash');
    const m3 = MODELS.find((m) => m.id === 'MiniMax-M3');
    expect(m4?.reasoning).toBe('depth');
    expect(flash?.reasoning).toBe('depth');
    expect(m3?.reasoning).toBe('variants');
  });

  it('keeps a context window of one million for both models', () => {
    expect(MODELS.every((model) => model.contextWindow === 1_000_000)).toBe(true);
  });

  it('keeps the limit of the answer in the catalog', () => {
    expect(MODELS.every((model) => model.maxTokens >= 4096)).toBe(true);
    expect(MODELS.every((model) => model.maxTokens <= 200_000)).toBe(true);
  });
});
