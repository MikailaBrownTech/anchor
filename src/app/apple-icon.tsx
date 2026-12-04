import { ImageResponse } from 'next/og';

// The home-screen icon for phones: the same anchor as the tab icon (app/icon.svg), full-bleed because iOS rounds the
// corners itself.
export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

const anchor =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M12 6v16"/><path d="m19 13 2-1a9 9 0 0 1-18 0l2 1"/><path d="M9 11h6"/><circle cx="12" cy="4" r="2"/></svg>';

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0b6b75' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`data:image/svg+xml,${encodeURIComponent(anchor)}`} width={118} height={118} alt="" />
      </div>
    ),
    size,
  );
}
