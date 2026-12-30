import { auditEvents, type AuditActorType } from '@familytree/schema';
import type { Db } from '../db/index.js';

export interface AuditEntryInput {
  actorType: AuditActorType;
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  beforeHash?: string | null;
  afterHash?: string | null;
  detail?: Record<string, unknown>;
}

/**
 * R10: Writes an append-only audit event inside the caller's DB or transaction.
 */
export async function writeAuditEvent(
  dbOrTx: Pick<Db, 'insert'>,
  entry: AuditEntryInput,
): Promise<void> {
  await dbOrTx.insert(auditEvents).values({
    actorType: entry.actorType,
    actorId: entry.actorId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    beforeHash: entry.beforeHash ?? null,
    afterHash: entry.afterHash ?? null,
    detail: entry.detail ?? {},
  });
}
