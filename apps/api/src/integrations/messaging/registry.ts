/**
 * Which adapter serves each message channel. Built from the server's environment: a channel
 * without credentials gets an UnconfiguredAdapter, so nothing is sent and nothing pretends to be.
 *
 * To add a provider: implement ChannelAdapter in this folder and choose it in `fromEnv` below
 * (see docs/MESSAGING.md).
 */
import type { MessageChannel } from '@prisma/client';
import { env } from '../../config/env.js';
import { AfricasTalkingSmsAdapter } from './africastalking.js';
import { UnconfiguredAdapter, type ChannelAdapter } from './channel.js';
import { EmailChannelAdapter } from './email-channel.js';
import { WhatsAppCloudAdapter } from './whatsapp-cloud.js';

function smsFromEnv(): ChannelAdapter {
  if (!env.AT_USERNAME || !env.AT_API_KEY) {
    return new UnconfiguredAdapter(
      'SMS',
      'africastalking',
      'AT_USERNAME and AT_API_KEY are not set',
    );
  }
  return new AfricasTalkingSmsAdapter({
    username: env.AT_USERNAME,
    apiKey: env.AT_API_KEY,
    senderId: env.AT_SENDER_ID || undefined,
    environment: env.AT_ENVIRONMENT,
  });
}

function whatsappFromEnv(): ChannelAdapter {
  if (!env.WHATSAPP_PHONE_NUMBER_ID || !env.WHATSAPP_ACCESS_TOKEN) {
    return new UnconfiguredAdapter(
      'WHATSAPP',
      'whatsapp_cloud',
      'WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN are not set',
    );
  }
  return new WhatsAppCloudAdapter({
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
    accessToken: env.WHATSAPP_ACCESS_TOKEN,
    apiVersion: env.WHATSAPP_API_VERSION,
  });
}

function fromEnv(channel: MessageChannel): ChannelAdapter {
  switch (channel) {
    case 'SMS':
      return smsFromEnv();
    case 'WHATSAPP':
      return whatsappFromEnv();
    case 'EMAIL':
      return new EmailChannelAdapter();
  }
}

const adapters = new Map<MessageChannel, ChannelAdapter>();

/** The adapter for a channel (built from the environment on first use). */
export function channelAdapter(channel: MessageChannel): ChannelAdapter {
  let adapter = adapters.get(channel);
  if (!adapter) {
    adapter = fromEnv(channel);
    adapters.set(channel, adapter);
  }
  return adapter;
}

/**
 * Test hook: replace the adapter of a channel (null restores the one built from the environment).
 * Like `setEmailSender`, this exists for automated tests only.
 */
export function setChannelAdapter(channel: MessageChannel, adapter: ChannelAdapter | null): void {
  if (adapter) adapters.set(channel, adapter);
  else adapters.delete(channel);
}
