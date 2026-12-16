'use client';
export default function ErrorState({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="state" role="alert">
      <h1>This page could not load</h1>
      <p className="muted">The data could not be read, so nothing is shown rather than something wrong. Your session and the trading worker are not affected.</p>
      {error.digest && <p className="muted" style={{ fontSize: 12 }}>Reference <code>{error.digest}</code></p>}
      <div className="actions" style={{ justifyContent: 'center', marginTop: 16 }}><button type="button" onClick={reset}>Try again</button><a className="chip" href="/">Back to start</a></div>
    </div>
  );
}
