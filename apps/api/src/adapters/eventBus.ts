import { PubSub } from '@google-cloud/pubsub';
import type { AppConfig } from '../config.js';

export type DomainEventName =
  | 'submission.created'
  | 'submission.validated'
  | 'submission.decided'
  | 'ingest.completed';

export interface EventBusAdapter {
  publish(event: DomainEventName, payload: Record<string, unknown>): Promise<void>;
  getLocalEvents?(): Array<{ event: DomainEventName; payload: Record<string, unknown>; at: string }>;
}

export class LocalEventBusAdapter implements EventBusAdapter {
  private readonly events: Array<{ event: DomainEventName; payload: Record<string, unknown>; at: string }> = [];

  async publish(event: DomainEventName, payload: Record<string, unknown>): Promise<void> {
    this.events.push({ event, payload, at: new Date().toISOString() });
  }

  getLocalEvents() {
    return [...this.events];
  }
}

export class PubSubEventBusAdapter implements EventBusAdapter {
  private readonly pubsub = new PubSub();

  constructor(private readonly topicPrefix: string) {}

  async publish(event: DomainEventName, payload: Record<string, unknown>): Promise<void> {
    const topicName = `${this.topicPrefix}-${event.replace(/\./g, '-')}`;
    try {
      await this.pubsub
        .topic(topicName)
        .publishMessage({ json: { event, ...payload, emittedAt: new Date().toISOString() } });
    } catch (err) {
      // Degraded-mode behavior (§15): Pub/Sub failure never blocks the workflow
      console.error(`[EventBus] Failed to publish ${event} to ${topicName}:`, err);
    }
  }
}

export function createEventBusAdapter(config: AppConfig): EventBusAdapter {
  if (config.eventBusMode === 'pubsub') {
    return new PubSubEventBusAdapter(config.pubsubTopicPrefix);
  }
  return new LocalEventBusAdapter();
}
