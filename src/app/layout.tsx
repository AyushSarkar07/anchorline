import './globals.css';
import type { Metadata } from 'next';
export const metadata: Metadata = { title: 'ANCHORLINE: The Signal Ledger', description: 'Autonomous, evidence-led paper-trading operations for Anchorline Capital', robots: { index: false, follow: false } };
export default function RootLayout({ children }: { children: React.ReactNode }) { return (<html lang="en"><body>{children}</body></html>); }
