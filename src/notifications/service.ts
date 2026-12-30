export interface NotificationProvider {
  channel: 'whatsapp' | 'sms' | 'email';
  isConfigured(): boolean;
  send(recipient: string, body: string): Promise<{ ok: boolean; id: string }>;
}

class WhatsAppBusinessCloudProvider implements NotificationProvider {
  channel = 'whatsapp' as const;

  isConfigured(): boolean {
    return Boolean(
      process.env['WHATSAPP_CLOUD_TOKEN'] && process.env['WHATSAPP_PHONE_NUMBER_ID'] && process.env['WHATSAPP_TEMPLATE_NAME']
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
          // WhatsApp only delivers free text within 24 hours of the person writing first, so updates
          // need a template approved by Meta with one variable, for example:
          // "Hello, an update on your HelixPool order: {{1}} Open HelixPool to see the details."
          type: 'template',
          template: {
            name: process.env['WHATSAPP_TEMPLATE_NAME'],
            language: { code: process.env['WHATSAPP_TEMPLATE_LANGUAGE'] || 'en' },
            components: [{ type: 'body', parameters: [{ type: 'text', text: body.replace(/\s+/g, ' ').slice(0, 900) }] }],
          },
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
    return Boolean(process.env['EMAIL_WEBHOOK_URL'] || (process.env['RESEND_API_KEY'] && process.env['EMAIL_FROM']));
  }

  async send(recipient: string, body: string): Promise<{ ok: boolean; id: string }> {
    if (process.env['RESEND_API_KEY'] && process.env['EMAIL_FROM']) {
      const ok = (await sendMessage({ email: recipient, phone: '' }, { subject: 'HelixPool update', body })) === 'email';
      return { ok, id: ok ? `email_${Date.now()}` : '' };
    }
    const webhookUrl = process.env['EMAIL_WEBHOOK_URL'] || '';
    if (!webhookUrl || !recipient) return { ok: false, id: '' };

    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: recipient, subject: 'HelixPool update', text: body }),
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

export async function deliverViaWaterfall(params: {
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

/** Send a sign-in code by email first, then SMS. Returns false when neither could be sent. */
export async function deliverCode(user: { email: string; phone: string }, code: string, purpose: string): Promise<boolean> {
  const message = `Your HelixPool code to ${purpose} is ${code}. It works for 30 minutes. Never share it: our team will not ask for it.`;
  for (const provider of [new EmailFallbackProvider(), new AfricasTalkingSmsProvider()]) {
    const recipient = provider.channel === 'email' ? user.email : user.phone;
    if (!recipient || !provider.isConfigured()) continue;
    try {
      if ((await provider.send(recipient, message)).ok) return true;
    } catch (err) {
      console.error(`Could not send a code by ${provider.channel}:`, err instanceof Error ? err.message : err);
    }
  }
  return false;
}

export const messagingReady = () => PROVIDERS.filter((p) => p.isConfigured()).map((p) => p.channel);

/**
 * Email to a named person, with a subject and a reply address. RESEND_API_KEY sends through resend.com;
 * EMAIL_WEBHOOK_URL sends through your own service. Tries WhatsApp or SMS when there is no email.
 */
export async function sendMessage(to: { email: string; phone: string }, message: { subject: string; body: string; replyTo?: string }): Promise<string> {
  const key = (process.env['RESEND_API_KEY'] || '').trim();
  const from = (process.env['EMAIL_FROM'] || '').trim();
  const hook = process.env['EMAIL_WEBHOOK_URL'] || '';
  const subject = message.subject.replace(/[\r\n]+/g, ' ').slice(0, 200);
  if (to.email && ((key && from) || hook)) {
    try {
      const res = key && from
        ? await fetch('https://api.resend.com/emails', {
          method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({ from, to: [to.email], subject, text: message.body, ...(message.replyTo ? { reply_to: message.replyTo } : {}) }),
        })
        : await fetch(hook, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({ to: to.email, subject, text: message.body, replyTo: message.replyTo ?? '' }),
        });
      if (res.ok) return 'email';
      console.error('Email was refused:', res.status);
    } catch (err) {
      console.error('Email failed:', err instanceof Error ? err.message : err);
    }
  }
  if (!to.phone) return '';
  const sent = await deliverViaWaterfall({ whatsapp: to.phone, email: '', messageBody: `${message.subject}. ${message.body}` });
  return sent.deliveryStatus === 'sent' ? sent.channel : '';
}
