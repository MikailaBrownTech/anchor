'use client';

import { useState } from 'react';

export function WordingBox({ start, max }: { start: string; max: number }) {
  const [body, setBody] = useState(start);
  return (
    <label>
      Proposed wording
      <textarea name="body" rows={8} maxLength={max} value={body} onChange={(e) => setBody(e.target.value)} required />
      <span className="muted">{body.length} / {max} characters</span>
    </label>
  );
}
