/**
 * Phase 5 Unified "messages" Tool & Multi-Channel Official API Adapters.
 *
 * Supported official channels:
 * - whatsapp_business (Meta WhatsApp Cloud API)
 * - telegram (Official Telegram Bot API)
 * - discord (Official Discord Bot API)
 * - assisted_personal (Phase 4 user-logged-in session handoff ONLY — no scraping, no passwords)
 *
 * Security invariants:
 * - All outbound send/reply actions throw ConfirmationRequiredError unless confirmed + previewShown.
 * - All inbound messages are scanned & wrapped strictly as untrusted DATA.
 */

import { fetchWithRateLimitBackoff } from './rateLimit.ts';
import {
  enforceConfirmBeforeSend,
  summarizeUntrustedTextLocally,
  wrapUntrustedData,
  type InjectionScanResult,
} from './untrustedContentGuard.ts';

export type MessagingChannel = 'whatsapp_business' | 'telegram' | 'discord' | 'assisted_personal';

export interface UnifiedMessageRecord {
  id: string;
  channel: MessagingChannel;
  sender: string;
  text: string;
  timestamp: string;
  chatId: string;
  injectionScan: InjectionScanResult;
  dataEnvelope: string;
}

export async function readTelegramMessages(botToken: string, limit = 15): Promise<UnifiedMessageRecord[]> {
  const res = await fetchWithRateLimitBackoff(
    `https://api.telegram.org/bot${encodeURIComponent(botToken)}/getUpdates?limit=${Math.min(50, limit)}`,
    {},
    { service: 'Telegram Bot API', maxRetries: 2 },
  );
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    description?: string;
    result?: Array<{
      update_id: number;
      message?: {
        message_id: number;
        date?: number;
        text?: string;
        chat?: { id: number; title?: string; username?: string };
        from?: { first_name?: string; username?: string };
      };
    }>;
  };
  if (!res.ok || json.ok === false) {
    throw new Error(json.description || `Telegram API error (HTTP ${res.status}).`);
  }
  return (json.result ?? [])
    .filter((u) => Boolean(u.message))
    .map((u) => {
      const msg = u.message!;
      const sender = msg.from?.username || msg.from?.first_name || 'Unknown';
      const wrapped = wrapUntrustedData('telegram', msg.text ?? '', { id: String(msg.message_id), sender });
      return {
        id: String(msg.message_id),
        channel: 'telegram',
        sender,
        text: wrapped.scan.sanitizedText,
        timestamp: msg.date ? new Date(msg.date * 1000).toISOString() : '',
        chatId: String(msg.chat?.id ?? ''),
        injectionScan: wrapped.scan,
        dataEnvelope: wrapped.envelope,
      };
    });
}

export async function sendTelegramMessageConfirmed(
  botToken: string,
  params: { chatId: string; text: string; replyToMessageId?: number; confirmed: boolean; previewShown: boolean },
): Promise<{ messageId: number }> {
  enforceConfirmBeforeSend({
    actionType: 'telegram_send_message',
    confirmed: params.confirmed,
    previewShown: params.previewShown,
    preview: { channel: 'telegram', chatId: params.chatId, text: params.text },
  });
  const res = await fetchWithRateLimitBackoff(
    `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: params.chatId.trim(),
        text: params.text.trim(),
        ...(params.replyToMessageId ? { reply_to_message_id: params.replyToMessageId } : {}),
      }),
    },
    { service: 'Telegram Bot API', maxRetries: 2 },
  );
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string; result?: { message_id: number } };
  if (!res.ok || !json.ok) {
    throw new Error(json.description || `Telegram send failed (HTTP ${res.status}).`);
  }
  return { messageId: json.result?.message_id ?? 0 };
}

export async function readDiscordMessages(
  botToken: string,
  channelId: string,
  limit = 15,
): Promise<UnifiedMessageRecord[]> {
  const safeChannelId = encodeURIComponent(channelId.trim());
  const res = await fetchWithRateLimitBackoff(
    `https://discord.com/api/v10/channels/${safeChannelId}/messages?limit=${Math.min(50, limit)}`,
    { headers: { Authorization: `Bot ${botToken}` } },
    { service: 'Discord Bot API', maxRetries: 2 },
  );
  const json = (await res.json().catch(() => [])) as Array<{
    id: string;
    content?: string;
    timestamp?: string;
    author?: { username?: string };
  }> | { message?: string };
  if (!res.ok || !Array.isArray(json)) {
    const msg = !Array.isArray(json) ? json.message : undefined;
    throw new Error(msg || `Discord API error (HTTP ${res.status}).`);
  }
  return json.map((m) => {
    const sender = m.author?.username ?? 'unknown';
    const wrapped = wrapUntrustedData('discord', m.content ?? '', { id: m.id, sender });
    return {
      id: m.id,
      channel: 'discord',
      sender,
      text: wrapped.scan.sanitizedText,
      timestamp: m.timestamp ?? '',
      chatId: channelId.trim(),
      injectionScan: wrapped.scan,
      dataEnvelope: wrapped.envelope,
    };
  });
}

export async function sendDiscordMessageConfirmed(
  botToken: string,
  params: { channelId: string; text: string; replyToMessageId?: string; confirmed: boolean; previewShown: boolean },
): Promise<{ id: string }> {
  enforceConfirmBeforeSend({
    actionType: 'discord_send_message',
    confirmed: params.confirmed,
    previewShown: params.previewShown,
    preview: { channel: 'discord', channelId: params.channelId, text: params.text },
  });
  const res = await fetchWithRateLimitBackoff(
    `https://discord.com/api/v10/channels/${encodeURIComponent(params.channelId.trim())}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bot ${botToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        content: params.text.trim(),
        ...(params.replyToMessageId ? { message_reference: { message_id: params.replyToMessageId } } : {}),
      }),
    },
    { service: 'Discord Bot API', maxRetries: 2 },
  );
  const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!res.ok || !json.id) {
    throw new Error(json.message || `Discord send failed (HTTP ${res.status}).`);
  }
  return { id: json.id };
}

export async function sendWhatsAppBusinessConfirmed(
  accessToken: string,
  phoneNumberId: string,
  params: { to: string; text: string; confirmed: boolean; previewShown: boolean },
): Promise<{ messageId?: string }> {
  enforceConfirmBeforeSend({
    actionType: 'whatsapp_business_send',
    confirmed: params.confirmed,
    previewShown: params.previewShown,
    preview: { channel: 'whatsapp_business', to: params.to, text: params.text },
  });
  const cleanTo = params.to.replace(/[^\d+]/g, '').replace(/^\+/, '');
  if (!cleanTo) throw new Error('Recipient phone number in E.164 format is required.');
  const res = await fetchWithRateLimitBackoff(
    `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId.trim())}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: cleanTo,
        type: 'text',
        text: { body: params.text.trim() },
      }),
    },
    { service: 'WhatsApp Business Cloud API', maxRetries: 2 },
  );
  const json = (await res.json().catch(() => ({}))) as { messages?: Array<{ id: string }>; error?: { message?: string } };
  if (!res.ok) {
    throw new Error(json.error?.message || `WhatsApp send failed (HTTP ${res.status}).`);
  }
  return { messageId: json.messages?.[0]?.id };
}

/**
 * Assisted Mode ONLY for personal accounts (WhatsApp personal / Instagram personal):
 * Never scrapes, never handles passwords, never bypasses limits/terms.
 * Prepares a confirm-before-send handoff payload for the user's own authenticated browser session.
 */
export function buildPersonalAssistedHandoff(params: {
  platform: 'whatsapp_personal' | 'instagram_personal';
  recipient: string;
  draftText: string;
  confirmed: boolean;
  previewShown: boolean;
}) {
  enforceConfirmBeforeSend({
    actionType: 'personal_assisted_handoff',
    confirmed: params.confirmed,
    previewShown: params.previewShown,
    preview: { platform: params.platform, recipient: params.recipient, draftText: params.draftText },
  });
  return {
    mode: 'assisted_user_session',
    platform: params.platform,
    recipient: params.recipient.trim(),
    draftText: params.draftText.trim(),
    notice:
      'Prepared for your own logged-in browser/app session (no scraping, no password storage, no rate-limit bypass). Review and click Send manually.',
    preparedAtIso: new Date().toISOString(),
  };
}

export function summarizeUnifiedMessages(messages: UnifiedMessageRecord[]) {
  return summarizeUntrustedTextLocally(
    messages.map((m) => ({
      title: `${m.channel.replace('_', ' ')} message`,
      sender: m.sender,
      body: m.text,
    })),
  );
}
