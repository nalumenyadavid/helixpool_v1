import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { batchParticipants, notificationLogs } from '../db/schema.ts';
import { renderDigestMessage } from './templates.ts';

export type NotificationChannel = 'whatsapp' | 'sms' | 'email' | 'digest';

export interface NotificationSendResult {
  channel: NotificationChannel;
  deliveryStatus: 'sent' | 'queued_rate_limit' | 'batched_digest' | 'failed' | 'adapter_preview';
  providerMessageId: string;
}

export interface NotificationProvider {
  channel: 'whatsapp' | 'sms' | 'email';
  isConfigured(): boolean;
  send(recipient: string, body: string): Promise<{ ok: boolean; id: string }>;
}

class WhatsAppBusinessCloudProvider implements NotificationProvider {
  channel = 'whatsapp' as const;

  isConfigured(): boolean {
    return Boolean(
      process.env['WHATSAPP_CLOUD_TOKEN'] && process.env['WHATSAPP_PHONE_NUMBER_ID']
    );
  }

  async send(recipient: string, body: string): Promise<{ ok: boolean; id: string }> {
    const token = process.env['WHATSAPP_CLOUD_TOKEN'] || '';
    const phoneId = process.env['WHATSAPP_PHONE_NUMBER_ID'] || '';
    const toDigits = recipient.replace(/[^0-9]/g, '');

    if (!token || !phoneId || !toDigits) {
      return { ok: false, id: '' };
    }

    const res = await fetch(
      `https://graph.facebook.com/v20.0/${encodeURIComponent(phoneId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: toDigits,
          type: 'text',
          text: { body },
        }),
        signal: AbortSignal.timeout(8000),
      }
    );

    if (!res.ok) return { ok: false, id: '' };
    const data = (await res.json()) as { messages?: Array<{ id?: string }> };
    return { ok: true, id: data.messages?.[0]?.id || `wa_${Date.now()}` };
  }
}

class AfricasTalkingSmsProvider implements NotificationProvider {
  channel = 'sms' as const;

  isConfigured(): boolean {
    return Boolean(
      process.env['AFRICASTALKING_API_KEY'] && process.env['AFRICASTALKING_USERNAME']
    );
  }

  async send(recipient: string, body: string): Promise<{ ok: boolean; id: string }> {
    const apiKey = process.env['AFRICASTALKING_API_KEY'] || '';
    const username = process.env['AFRICASTALKING_USERNAME'] || '';
    if (!apiKey || !username || !recipient) return { ok: false, id: '' };

    const res = await fetch('https://api.africastalking.com/version1/messaging', {
      method: 'POST',
      headers: {
        apiKey,
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        username,
        to: recipient,
        message: body,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) return { ok: false, id: '' };
    const data = (await res.json()) as {
      SMSMessageData?: { Recipients?: Array<{ messageId?: string }> };
    };
    return {
      ok: true,
      id: data.SMSMessageData?.Recipients?.[0]?.messageId || `at_${Date.now()}`,
    };
  }
}

class EmailFallbackProvider implements NotificationProvider {
  channel = 'email' as const;

  isConfigured(): boolean {
    return Boolean(process.env['EMAIL_WEBHOOK_URL']);
  }

  async send(recipient: string, body: string): Promise<{ ok: boolean; id: string }> {
    const webhookUrl = process.env['EMAIL_WEBHOOK_URL'] || '';
    if (!webhookUrl || !recipient) return { ok: false, id: '' };

    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: recipient, subject: 'HelixPool Shipment Update', text: body }),
      signal: AbortSignal.timeout(8000),
    });

    return { ok: res.ok, id: res.ok ? `email_${Date.now()}` : '' };
  }
}

const PROVIDERS: NotificationProvider[] = [
  new WhatsAppBusinessCloudProvider(),
  new AfricasTalkingSmsProvider(),
  new EmailFallbackProvider(),
];

async function deliverViaWaterfall(params: {
  whatsapp: string;
  email: string;
  messageBody: string;
}): Promise<{
  channel: 'whatsapp' | 'sms' | 'email';
  recipient: string;
  deliveryStatus: 'sent' | 'adapter_preview';
  providerMessageId: string;
}> {
  for (const provider of PROVIDERS) {
    const recipient = provider.channel === 'email' ? params.email : params.whatsapp;
    if (!recipient) continue;
    if (!provider.isConfigured()) continue;

    try {
      const result = await provider.send(recipient, params.messageBody);
      if (result.ok) {
        return {
          channel: provider.channel,
          recipient,
          deliveryStatus: 'sent',
          providerMessageId: result.id,
        };
      }
    } catch (err) {
      console.error(`Notification provider ${provider.channel} failed:`, err);
    }
  }

  // Fallback preview record when no external provider credentials are configured
  return {
    channel: params.whatsapp ? 'whatsapp' : 'email',
    recipient: params.whatsapp || params.email || 'Unassigned',
    deliveryStatus: 'adapter_preview',
    providerMessageId: `preview_${Date.now()}`,
  };
}

export async function dispatchParticipantNotification(params: {
  batchId: number;
  participantId: number;
  exceptionId?: number | null;
  eventKey: string;
  messageBody: string;
  bypassRateLimit?: boolean;
}): Promise<NotificationSendResult> {
  const [participant] = await db
    .select()
    .from(batchParticipants)
    .where(eq(batchParticipants.id, params.participantId));

  if (!participant) {
    return {
      channel: 'whatsapp',
      deliveryStatus: 'failed',
      providerMessageId: '',
    };
  }

  // Rate limit: max 1 outbound message per participant per hour
  if (!params.bypassRateLimit) {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const recentSends = await db
      .select({ id: notificationLogs.id })
      .from(notificationLogs)
      .where(
        and(
          eq(notificationLogs.participantId, participant.id),
          gte(notificationLogs.createdAt, oneHourAgo),
          inArray(notificationLogs.deliveryStatus, ['sent', 'adapter_preview', 'batched_digest'])
        )
      )
      .limit(1);

    if (recentSends.length > 0) {
      await db.insert(notificationLogs).values({
        batchId: params.batchId,
        participantId: participant.id,
        exceptionId: params.exceptionId ?? null,
        eventKey: params.eventKey,
        channel: 'whatsapp',
        recipient: participant.whatsapp || participant.email,
        messageBody: params.messageBody,
        deliveryStatus: 'queued_rate_limit',
        providerMessageId: '',
        digestGroupId: '',
      });

      return {
        channel: 'whatsapp',
        deliveryStatus: 'queued_rate_limit',
        providerMessageId: '',
      };
    }
  }

  const delivered = await deliverViaWaterfall({
    whatsapp: participant.whatsapp,
    email: participant.email,
    messageBody: params.messageBody,
  });

  await db.insert(notificationLogs).values({
    batchId: params.batchId,
    participantId: participant.id,
    exceptionId: params.exceptionId ?? null,
    eventKey: params.eventKey,
    channel: delivered.channel,
    recipient: delivered.recipient,
    messageBody: params.messageBody,
    deliveryStatus: delivered.deliveryStatus,
    providerMessageId: delivered.providerMessageId,
    digestGroupId: '',
  });

  return {
    channel: delivered.channel,
    deliveryStatus: delivered.deliveryStatus,
    providerMessageId: delivered.providerMessageId,
  };
}

export async function flushPendingNotificationDigests(): Promise<{
  digestsSent: number;
  notificationsBatched: number;
}> {
  const queued = await db
    .select()
    .from(notificationLogs)
    .where(eq(notificationLogs.deliveryStatus, 'queued_rate_limit'))
    .orderBy(desc(notificationLogs.createdAt));

  if (queued.length === 0) {
    return { digestsSent: 0, notificationsBatched: 0 };
  }

  const byParticipant = new Map<number, typeof queued>();
  for (const row of queued) {
    const list = byParticipant.get(row.participantId) || [];
    list.push(row);
    byParticipant.set(row.participantId, list);
  }

  let digestsSent = 0;
  let notificationsBatched = 0;
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

  for (const [participantId, rows] of byParticipant.entries()) {
    const recentSends = await db
      .select({ id: notificationLogs.id })
      .from(notificationLogs)
      .where(
        and(
          eq(notificationLogs.participantId, participantId),
          gte(notificationLogs.createdAt, oneHourAgo),
          inArray(notificationLogs.deliveryStatus, ['sent', 'adapter_preview'])
        )
      )
      .limit(1);

    if (recentSends.length > 0) continue;

    const [participant] = await db
      .select()
      .from(batchParticipants)
      .where(eq(batchParticipants.id, participantId));
    if (!participant) continue;

    const digestBody = renderDigestMessage(
      participant.name,
      `Batch #${rows[0].batchId}`,
      rows.map((r) => r.messageBody)
    );

    const delivered = await deliverViaWaterfall({
      whatsapp: participant.whatsapp,
      email: participant.email,
      messageBody: digestBody,
    });

    const digestGroupId = `digest_${Date.now()}_${participantId}`;
    await db.insert(notificationLogs).values({
      batchId: rows[0].batchId,
      participantId,
      exceptionId: null,
      eventKey: 'hourly_digest',
      channel: 'digest',
      recipient: delivered.recipient,
      messageBody: digestBody,
      deliveryStatus: delivered.deliveryStatus,
      providerMessageId: delivered.providerMessageId,
      digestGroupId,
    });

    const rowIds = rows.map((r) => r.id);
    await db
      .update(notificationLogs)
      .set({
        deliveryStatus: 'batched_digest',
        digestGroupId,
      })
      .where(inArray(notificationLogs.id, rowIds));

    digestsSent += 1;
    notificationsBatched += rowIds.length;
  }

  return { digestsSent, notificationsBatched };
}
