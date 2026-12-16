'use client';
export function RefreshButton() { return <button type="button" className="ghost" onClick={() => window.location.reload()} aria-label="Reload this page with the latest records">Refresh data</button>; }
