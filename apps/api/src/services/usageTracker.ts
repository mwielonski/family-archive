import { usageEvents } from '@familytree/schema';
import type { Db } from '../db/index.js';
import type { AuthenticatedUser } from './authService.js';

export const ALLOWED_USAGE_EVENT_TYPES = [
  'page_view',
  'person_view',
  'document_view',
  'story_view',
  'search',
  'ask_ai',
  'persona_chat',
] as const;

export type UsageEventType = (typeof ALLOWED_USAGE_EVENT_TYPES)[number];

export const ALLOWED_SECTIONS = [
  'trees',
  'story',
  'origins',
  'places',
  'timeline',
  'people',
  'archive',
  'stories',
  'lore',
  'questions',
  'contribute',
  'about',
  'admin',
] as const;

export type UsageSection = (typeof ALLOWED_SECTIONS)[number];

/**
 * Records a lightweight, privacy-respecting usage event.
 * Never stores search queries, Ask AI questions, or chat prompt text.
 * Non-fatal: errors are swallowed so telemetry never interrupts user flows.
 */
export async function recordUsageEvent(
  db: Db,
  user: AuthenticatedUser,
  event: {
    eventType: UsageEventType;
    section?: string | null;
    entityType?: 'person' | 'document' | 'story' | null;
    entityId?: string | null;
  },
): Promise<void> {
  try {
    const safeSection =
      event.section && (ALLOWED_SECTIONS as readonly string[]).includes(event.section) ? event.section : null;
    const safeEntityId = event.entityId ? event.entityId.slice(0, 160) : null;
    await db.insert(usageEvents).values({
      userId: user.id,
      userRole: user.role,
      eventType: event.eventType,
      section: safeSection,
      entityType: event.entityType ?? null,
      entityId: safeEntityId,
    });
  } catch {
    // Non-fatal: never interrupt normal API reads/writes
  }
}
