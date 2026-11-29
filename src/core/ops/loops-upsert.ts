/** Source-independent creation for callers that already identified an open loop. */
import { z } from 'zod';
import { OperationError, type Operation } from './contract.ts';
import { sourceScopeOpts } from './context.ts';
import { validateSourceId } from '../utils.ts';
import { upsertOpenLoop } from '../loops/loops-store.ts';

const loopTypes = ['commitment_owed_by_me', 'commitment_owed_to_me',
  'unanswered_inbound', 'unanswered_outbound', 'decision_pending'] as const;
const text = z.string().trim().min(1).max(2000);
const timestamp = z.iso.datetime({ offset: true });
const input = z.object({
  key: text,
  loop_type: z.enum(loopTypes),
  summary: text,
  source_id: text.optional(),
  counterparty_slug: text.optional(),
  counterparty_email: text.optional(),
  thread_id: text.optional(),
  page_slug: text.optional(),
  due_at: timestamp.optional(),
  clear_due_at: z.boolean().optional(),
  correct_activity_at: z.boolean().optional(),
  last_activity_at: timestamp,
  evidence: z.array(z.object({
    message_id: text.optional(), page_slug: text.optional(), quote: text.optional(),
  }).strict()).max(50).default([]),
});

/** Factory so `loopsOperations` is the operation's single exporting module (build-operation-manifest). */
export const loopsUpsertOperation = (): Operation => ({
  name: 'loops_upsert',
  description: 'Create or update an open loop from any source. Reuse a stable key and the actual ' +
    'evidence activity timestamp on retries. Closed loops reopen only for newer activity. ' +
    'Writes a manual loop record; does not run extraction or create facts/edges.',
  params: {
    key: { type: 'string', required: true, description: 'Stable caller-owned identity within the source; keep it unchanged when rewording the summary.' },
    loop_type: { type: 'string', required: true, enum: [...loopTypes], description: 'Kind of outstanding work.' },
    summary: { type: 'string', required: true, description: 'Outstanding action or decision.' },
    last_activity_at: { type: 'string', required: true, description: 'ISO timestamp with timezone of supporting activity, not the time of this API call.' },
    source_id: { type: 'string', description: 'Existing source (default: routed source).' },
    counterparty_slug: { type: 'string', description: 'Optional existing person/entity slug.' },
    counterparty_email: { type: 'string', description: 'Optional counterparty email.' },
    thread_id: { type: 'string', description: 'Optional email thread ID.' },
    page_slug: { type: 'string', description: 'Optional supporting Brain page.' },
    due_at: { type: 'string', description: 'Optional ISO deadline with timezone. Omission preserves an existing deadline; clear_due_at clears it.' },
    correct_activity_at: { type: 'boolean', description: 'Explicitly replace an incorrect activity timestamp on an open loop, including moving it backward. Does not reopen closed loops.' },
    clear_due_at: { type: 'boolean', description: 'Clear an existing deadline when it is unsupported or withdrawn.' },
    evidence: { type: 'array', items: { type: 'object', properties: { message_id: { type: 'string' }, page_slug: { type: 'string' }, quote: { type: 'string' } } }, description: 'Evidence objects with optional message_id, page_slug, quote. Replaces existing evidence; defaults to [].' },
  },
  mutating: true,
  scope: 'write',
  outputRedaction: 'no_stored_text',
  handler: async (ctx, params) => {
    const parsed = input.safeParse(params);
    if (!parsed.success) throw new OperationError('invalid_params', parsed.error.message);
    const p = parsed.data;
    if (p.clear_due_at && p.due_at) throw new OperationError('invalid_params', 'Specify due_at or clear_due_at, not both');
    const sourceId = p.source_id ?? ctx.sourceId ?? 'default';
    validateSourceId(sourceId);
    if (ctx.remote !== false) {
      const scope = sourceScopeOpts(ctx);
      if (!(scope.sourceId === sourceId || scope.sourceIds?.includes(sourceId))) {
        throw new OperationError('permission_denied', 'loops_upsert: target source is outside the caller scope');
      }
    }
    if (ctx.dryRun) return { dry_run: true, action: 'loops_upsert', source_id: sourceId, key: p.key };
    const result = await upsertOpenLoop(ctx.engine, {
      sourceId, dedupKey: `manual:${p.key}`, loopType: p.loop_type,
      summary: p.summary, evidence: p.evidence,
      counterpartySlug: p.counterparty_slug, counterpartyEmail: p.counterparty_email,
      threadId: p.thread_id, pageSlug: p.page_slug, dueAt: p.due_at, clearDueAt: p.clear_due_at,
      lastActivityAt: p.last_activity_at, correctActivityAt: p.correct_activity_at, detector: 'manual',
    });
    return { ...result, source_id: sourceId };
  },
});
