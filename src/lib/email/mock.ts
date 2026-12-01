import type { EmailProvider } from './types';

/** Used in tests, and whenever no email service is set up. Addresses ending in "@fail.test" simulate a failure. */
export function mockEmail(): EmailProvider & { sent: { to: string; subject: string; text: string }[] } {
  const sent: { to: string; subject: string; text: string }[] = [];
  return {
    name: 'mock',
    sent,
    async send(to, subject, text) {
      sent.push({ to, subject, text });
      return { status: to.endsWith('@fail.test') ? 'failed' : 'practice' };
    },
  };
}
