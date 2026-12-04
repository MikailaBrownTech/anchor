import Link from 'next/link';
import { SearchX } from 'lucide-react';

export default function StaffNotFound() {
  return (
    <section className="card state">
      <span className="state-icon"><SearchX aria-hidden size={26} /></span>
      <h1>We could not find that</h1>
      <p className="muted">The page or record may have been removed, or the link is not quite right.</p>
      <p className="actions" style={{ justifyContent: 'center' }}>
        <Link className="btn" href="/caseload">Back to the dashboard</Link>
        <Link className="btn alt" href="/people">Everyone</Link>
      </p>
    </section>
  );
}
