import './globals.css';
import type { Metadata } from 'next';
import { Instrument_Serif, DM_Sans, IBM_Plex_Mono } from 'next/font/google';

// Three voices: an editorial serif for headlines and headline figures, a quiet sans for the interface, a mono for times, prices and IDs.
const serif = Instrument_Serif({ subsets: ['latin'], weight: '400', style: ['normal', 'italic'], variable: '--font-serif', display: 'swap' });
const sans = DM_Sans({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-mono', display: 'swap' });

export const metadata: Metadata = { title: 'ANCHORLINE: The Signal Ledger', description: 'Autonomous, evidence-led paper-trading operations for Anchorline Capital', robots: { index: false, follow: false } };
export default function RootLayout({ children }: { children: React.ReactNode }) { return (<html lang="en" className={`${serif.variable} ${sans.variable} ${mono.variable}`}><body>{children}</body></html>); }
