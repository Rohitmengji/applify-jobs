import { describe, it, expect, beforeEach, vi } from 'vitest';
import { read, readPreserving, stamp } from '@/core/storage/versioned';

describe('versioned envelope', () => {
  it('round-trips a stamped payload', () => {
    expect(read(stamp(1, [1, 2, 3]), 1, [])).toEqual([1, 2, 3]);
  });

  it('resets on an unknown version', () => {
    expect(read(stamp(2, ['stale']), 1, ['default'])).toEqual(['default']);
  });

  it('resets on data written before versioning existed', () => {
    expect(read(['raw', 'legacy'], 1, [])).toEqual([]);
  });

  it('resets on absent data', () => {
    expect(read(undefined, 1, ['default'])).toEqual(['default']);
  });

  it('never throws on a shape it cannot recognise', () => {
    expect(() => read('not an envelope', 1, [])).not.toThrow();
    expect(() => read(42, 1, [])).not.toThrow();
    expect(() => read(null, 1, [])).not.toThrow();
  });
});

describe('readPreserving', () => {
  it('hands legacy data to the migrator instead of discarding it', () => {
    const legacy = { 'text|email': { value: 'a@b.com' } };
    const out = readPreserving(legacy, 1, {}, (l) => l as Record<string, unknown>);
    expect(out).toEqual(legacy);
  });

  it('migrates a payload stamped with an older version', () => {
    const out = readPreserving(stamp(0, { a: 1 }), 1, {}, (l) => l as Record<string, unknown>);
    expect(out).toEqual({ a: 1 });
  });

  it('still returns the default for genuinely absent data', () => {
    expect(readPreserving(undefined, 1, { fresh: true }, () => ({}))).toEqual({ fresh: true });
  });
});

// The property that matters at the call site: an upgrade must not silently empty the two
// stores whose contents the user typed by hand.
describe('stores that must survive a version bump', () => {
  const local: Record<string, unknown> = {};
  beforeEach(() => {
    for (const k of Object.keys(local)) delete local[k];
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: async (k: string) => ({ [k]: local[k] }),
          set: async (o: Record<string, unknown>) => {
            Object.assign(local, o);
          },
          remove: async (k: string) => {
            delete local[k];
          },
        },
      },
    });
  });

  it('learnStore reads answers written before versioning', async () => {
    local['learnedFields'] = { 'text|notice period': { value: '2 months', uses: 1 } };
    const { getLearned } = await import('@/core/storage/learnStore');
    const map = await getLearned();
    expect(Object.keys(map)).toEqual(['text|notice period']);
  });

  it('profileVariants reads an index written before versioning', async () => {
    local['profileVariants'] = [{ id: 'v1', name: 'Frontend', createdAt: 1 }];
    const { getVariants } = await import('@/core/storage/profileVariants');
    expect((await getVariants()).map((v) => v.name)).toEqual(['Frontend']);
  });
});
