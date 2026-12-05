import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailSender {
  readonly enabled: boolean;
  send(message: EmailMessage): Promise<void>;
}

/** Used when SMTP is not configured: nothing is sent and nothing pretends to be sent. */
class DisabledEmailSender implements EmailSender {
  readonly enabled = false;
  async send(message: EmailMessage): Promise<void> {
    logger.warn(
      { subject: message.subject },
      'email delivery is disabled (SMTP_HOST not set); message not sent',
    );
  }
}

class SmtpEmailSender implements EmailSender {
  readonly enabled = true;
  private readonly transporter: Transporter;
  constructor() {
    this.transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    });
  }
  async send(message: EmailMessage): Promise<void> {
    await this.transporter.sendMail({ from: env.MAIL_FROM, ...message });
  }
}

let sender: EmailSender = env.smtpEnabled ? new SmtpEmailSender() : new DisabledEmailSender();

export function emailSender(): EmailSender {
  return sender;
}

/** Test hook: replace the sender (e.g. with an in-memory outbox). */
export function setEmailSender(next: EmailSender) {
  sender = next;
}

/** Sends without failing the caller's request; delivery problems are logged. */
export async function sendEmailSafely(message: EmailMessage): Promise<boolean> {
  try {
    await sender.send(message);
    return sender.enabled;
  } catch (err) {
    logger.error({ err, subject: message.subject }, 'email delivery failed');
    return false;
  }
}
