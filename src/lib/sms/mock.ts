import type { SmsProvider } from './types';

/** Test and demo provider. Numbers ending in 0000 simulate a delivery failure. */
export function mockProvider(): SmsProvider & { sent: { to: string; body: string }[] } {
  const sent: { to: string; body: string }[] = [];
  return {
    name: 'mock',
    sent,
    async send(to, body) {
      sent.push({ to, body });
      return { status: to.endsWith('0000') ? 'failed' : 'delivered' };
    },
  };
}
