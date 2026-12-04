'use client';

import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';

// A page that fails or takes too long ends here, with a way forward, instead of a blank or broken screen.
export default function StaffError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <section className="card state" role="alert">
      <span className="state-icon warn"><TriangleAlert aria-hidden size={26} /></span>
      <h1>This page did not load</h1>
      <p className="muted">It may have taken too long, or something went wrong on our side. Nothing you entered was lost or sent. Try again.</p>
      <p className="actions" style={{ justifyContent: 'center' }}>
        <button onClick={() => reset()}>Try again</button>
        <Link className="btn alt" href="/caseload">Back to the dashboard</Link>
      </p>
      {error.digest && <p className="muted">If it keeps happening, tell your program manager this code: {error.digest}</p>}
    </section>
  );
}
