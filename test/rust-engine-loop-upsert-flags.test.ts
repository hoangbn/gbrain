/**
 * The Rust engine's upsertOpenLoop refuses the deadline-clear and activity-correction options it cannot store.
 *
 * 1. Protects: a `loops_upsert` with `clear_due_at` or `correct_activity_at` on a Rust brain fails with
 *    `engine_capability_missing` before the store runs, instead of reporting a write that kept the old deadline or
 *    activity time (the SQL engines honour both in engine-sql/open-loops.ts).
 * 2. Fails when: the member forwards the upsert to the store with either option set.
 * 3. Real seams: the upsertOpenLoop store member with a stub store that records each call.
 */
import { describe, expect, test } from 'bun:test';
import { upsertOpenLoop } from '../src/core/rust-engine/store-members/open-loops.ts';
import type { StoreBrain } from '../src/core/rust-engine/store.ts';
import type { OpenLoopUpsert } from '../src/core/loops/loops-store.ts';

function stubBrain() {
  const calls: unknown[] = [];
  const brain = {
    upsertOpenLoop: async (input: unknown) => { calls.push(input); return { id: 1, created: true, applied: true }; },
  } as unknown as StoreBrain;
  return { brain, calls };
}

const loop: OpenLoopUpsert = {
  sourceId: 'default', dedupKey: 'manual:k', loopType: 'commitment_owed_by_me', summary: 's', evidence: [],
  detector: 'manual', lastActivityAt: '2026-03-01T10:00:00.000Z',
};

describe('RustEngine upsertOpenLoop store-only options', () => {
  for (const option of ['clearDueAt', 'correctActivityAt'] as const) {
    test(`${option} refuses and never reaches the store`, async () => {
      const { brain, calls } = stubBrain();
      let error: unknown;
      try { await upsertOpenLoop(brain, { ...loop, [option]: true }); } catch (e) { error = e; }
      expect((error as { code?: string })?.code).toBe('engine_capability_missing');
      expect(String((error as Error).message)).toContain(`option ${option}`);
      expect(calls).toHaveLength(0);
    });
  }

  test('an ordinary upsert still reaches the store', async () => {
    const { brain, calls } = stubBrain();
    await upsertOpenLoop(brain, { ...loop, clearDueAt: false, correctActivityAt: false });
    expect(calls).toHaveLength(1);
  });
});
