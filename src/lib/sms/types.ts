// Every SMS vendor implements this. Sprint 1 ships a mock. A real vendor (Twilio, Telnyx) is a later,
// separate adapter that does not change any calling code.
export type SendResult = { status: 'delivered' | 'failed' };

export interface SmsProvider {
  readonly name: string;
  /** `to` is a 10-digit US number. */
  send(to: string, body: string): Promise<SendResult>;
}
