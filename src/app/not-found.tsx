export default function NotFound() {
  return (
    <div className="state"><h1>Nothing here</h1><p className="muted">This record does not exist in the current environment (live pilot or demo replay), or you do not have access to it.</p>
      <div className="actions" style={{ justifyContent: 'center', marginTop: 16 }}><a className="chip" href="/">Back to start</a></div></div>
  );
}
