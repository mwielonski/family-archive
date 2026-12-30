import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppConfig } from '../config.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailAdapter {
  send(message: EmailMessage): Promise<void>;
  getSentEmails?(): EmailMessage[];
}

export class LocalEmailAdapter implements EmailAdapter {
  private readonly sent: EmailMessage[] = [];
  private readonly outboxDir: string;

  constructor(config: AppConfig) {
    this.outboxDir = path.resolve(process.cwd(), config.localStorageDir, 'outbox');
  }

  async send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
    try {
      await fs.mkdir(this.outboxDir, { recursive: true });
      const fileName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`;
      await fs.writeFile(
        path.join(this.outboxDir, fileName),
        JSON.stringify({ ...message, sentAt: new Date().toISOString() }, null, 2),
      );
    } catch {
      // Never block workflow
    }
  }

  getSentEmails(): EmailMessage[] {
    return [...this.sent];
  }
}

export class ResendEmailAdapter implements EmailAdapter {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    if (!this.apiKey) return;
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
        }),
      });
      if (!res.ok) {
        console.error(`[Email] Resend failed (${res.status}):`, await res.text());
      }
    } catch (err) {
      // Degraded-mode (§9): failed email never blocks workflow
      console.error('[Email] Resend error:', err);
    }
  }
}

export class SendGridEmailAdapter implements EmailAdapter {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    if (!this.apiKey) return;
    try {
      const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: message.to }] }],
          from: { email: this.from.match(/<(.+)>/)?.[1] || this.from },
          subject: message.subject,
          content: [
            { type: 'text/plain', value: message.text },
            ...(message.html ? [{ type: 'text/html', value: message.html }] : []),
          ],
        }),
      });
      if (!res.ok) {
        console.error(`[Email] SendGrid failed (${res.status}):`, await res.text());
      }
    } catch (err) {
      console.error('[Email] SendGrid error:', err);
    }
  }
}

export function createEmailAdapter(config: AppConfig): EmailAdapter {
  if (config.emailMode === 'resend' && config.resendApiKey) {
    return new ResendEmailAdapter(config.resendApiKey, config.emailFrom);
  }
  if (config.emailMode === 'sendgrid' && config.sendgridApiKey) {
    return new SendGridEmailAdapter(config.sendgridApiKey, config.emailFrom);
  }
  return new LocalEmailAdapter(config);
}
