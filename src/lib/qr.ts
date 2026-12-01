import QRCode from 'qrcode';

/** What the release card code holds: opens the phone's messaging app with START ready to send. */
export const enrollPayload = (smsNumber: string) => `SMSTO:+1${smsNumber}:START`;

/** A QR code as an image data URL. Generated on this server, so nothing is sent to an outside service. */
export async function qrDataUrl(text: string): Promise<string> {
  const svg = await QRCode.toString(text, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
