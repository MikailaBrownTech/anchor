// Shown while a staff page is being prepared, so the screen is never blank.
export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading">
      <div className="skeleton" style={{ width: 260, height: 30, marginBottom: 10 }} />
      <div className="skeleton" style={{ width: 380, height: 16, marginBottom: 26 }} />
      <div className="tiles">
        {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ height: 88, borderRadius: 14 }} />)}
      </div>
      <div className="skeleton" style={{ height: 220, borderRadius: 14, marginBottom: 18 }} />
      <div className="skeleton" style={{ height: 160, borderRadius: 14 }} />
    </div>
  );
}
