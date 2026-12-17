import React from 'react';

/** Original artwork: information (many small signals on the left) converging through connected nodes into a few decisions on the right.
 *  Generated from a fixed seed so it never changes between renders. Pure SVG, no data, no animation beyond a slow CSS shimmer. */
export function SignalNetwork({ className = '', density = 1 }: { className?: string; density?: number }) {
  let s = 20261217; const rnd = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const cols = 9, rows = Math.round(10 * density);
  const nodes: { x: number; y: number; r: number; key: boolean }[] = [];
  for (let c = 0; c < cols; c++) {
    const n = Math.max(2, Math.round(rows * (1 - c / (cols * 1.15))));
    for (let i = 0; i < n; i++) nodes.push({ x: 40 + c * 105 + (rnd() - .5) * 46, y: 40 + (i + .5) * (520 / n) + (rnd() - .5) * 34, r: 1.6 + rnd() * 2.2 + c * .18, key: rnd() > .86 });
  }
  const edges: [number, number][] = [];
  nodes.forEach((a, i) => { nodes.forEach((b, j) => { if (b.x > a.x + 60 && b.x < a.x + 170 && Math.abs(b.y - a.y) < 120 && rnd() > .62) edges.push([i, j]); }); });
  return (
    <svg className={`signal-net ${className}`} viewBox="0 0 1000 600" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <defs><linearGradient id="snFade" x1="0" x2="1"><stop offset="0" stopColor="#D69B55" stopOpacity=".12" /><stop offset="1" stopColor="#D69B55" stopOpacity=".62" /></linearGradient></defs>
      {edges.map(([i, j], k) => <path key={k} d={`M${nodes[i].x},${nodes[i].y} C${(nodes[i].x + nodes[j].x) / 2},${nodes[i].y} ${(nodes[i].x + nodes[j].x) / 2},${nodes[j].y} ${nodes[j].x},${nodes[j].y}`} fill="none" stroke="url(#snFade)" strokeWidth=".9" className={k % 7 === 0 ? 'sn-flow' : ''} />)}
      {nodes.map((n, i) => <g key={i}>{n.key && <circle cx={n.x} cy={n.y} r={n.r + 5} fill="none" stroke="#D69B55" strokeOpacity=".35" />}<circle cx={n.x} cy={n.y} r={n.r} fill={n.key ? '#D69B55' : '#8b97a1'} fillOpacity={n.key ? 1 : .55} /></g>)}
    </svg>
  );
}
