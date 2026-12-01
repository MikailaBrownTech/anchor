// Sends through Resend (https://resend.com/docs/api-reference/emails/send-email). Plain text only.
import type { EmailProvider } from './types';

export function resendProvider(apiKey: string, from: string, post: typeof fetch = fetch): EmailProvider {
  return {
    name: 'resend',
    async send(to, subject, text) {
      try {
        const res = await post('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'User-Agent': 'anchor' },
          body: JSON.stringify({ from, to: [to], subject, text }),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) return { status: 'sent' };
        // Only the status code is logged: never the address, the message or the key.
        console.error(`Email was refused by the email service (status ${res.status}).`);
      } catch (e) {
        console.error('Email service could not be reached:', e instanceof Error ? e.name : 'unknown error');
      }
      return { status: 'failed' };
    },
  };
}
