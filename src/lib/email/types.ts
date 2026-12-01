// Every email service implements this, so calling code never depends on one vendor.
export type EmailResult = {
  /** 'sent' means the service accepted it, not that it arrived. 'practice' means nothing was sent at all. */
  status: 'sent' | 'practice' | 'failed';
};

export interface EmailProvider {
  readonly name: string;
  send(to: string, subject: string, text: string): Promise<EmailResult>;
}
