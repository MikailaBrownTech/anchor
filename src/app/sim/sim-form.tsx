'use client';

/** Deleting an enrollment cannot be undone, so it asks first. */
export function DeleteEnrollmentButton({ phone, to }: { phone: string; to: string }) {
  return (
    <form
      method="post"
      action="/sim/delete"
      onSubmit={(e) => {
        if (!window.confirm(`Delete everything for ${phone}: enrollment, consent, appointments, alerts and texts?`)) e.preventDefault();
      }}
    >
      <input type="hidden" name="phone" value={phone} />
      <input type="hidden" name="to" value={to} />
      <button className="simbtn danger">Delete enrollment…</button>
    </form>
  );
}
