/**
 * The e-mail sender (src/integrations/email) seen through the channel contract, so an EMAIL
 * customer channel can use the same outbound pipeline as SMS and WhatsApp.
 */
import { emailSender } from '../email/email.js';
import {
  ChannelSendError,
  type ChannelAdapter,
  type ChannelMessage,
  type ChannelSendResult,
} from './channel.js';

export class EmailChannelAdapter implements ChannelAdapter {
  readonly channel = 'EMAIL' as const;
  readonly provider = 'smtp';

  get configured(): boolean {
    return emailSender().enabled;
  }

  get disabledReason(): string | undefined {
    return this.configured ? undefined : 'SMTP_HOST is not set';
  }

  async send(message: ChannelMessage): Promise<ChannelSendResult> {
    if (!this.configured) throw new ChannelSendError('E-mail is not configured', false);
    try {
      await emailSender().send({
        to: message.to,
        subject: message.subject ?? message.body.slice(0, 80),
        text: message.body,
      });
    } catch {
      throw new ChannelSendError('The mail server did not accept the message', true, 'SMTP');
    }
    return { providerMessageId: null };
  }
}
