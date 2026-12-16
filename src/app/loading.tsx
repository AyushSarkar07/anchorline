export default function Loading() {
  return (
    <div className="state" role="status" aria-live="polite" aria-busy="true">
      <div className="skeleton" style={{ height: 28, width: 220, margin: '0 auto 14px' }} />
      <div className="skeleton" style={{ height: 14, width: 340, maxWidth: '100%', margin: '0 auto 8px' }} />
      <div className="skeleton" style={{ height: 14, width: 280, maxWidth: '100%', margin: '0 auto' }} />
      <p className="muted" style={{ marginTop: 18 }}>Loading the ledger…</p>
    </div>
  );
}
