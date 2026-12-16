import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
/** Fails (exit 1) if a tracked file looks like it contains a credential. Run in CI and before every push. */
const PATTERNS: [string, RegExp][] = [
  ['Anthropic key', /sk-ant-[A-Za-z0-9_\-]{20,}/], ['Alpaca key id', /\bPK[A-Z0-9]{18,}\b/], ['Google API key', /\bAIza[0-9A-Za-z_\-]{30,}\b/], ['Google AQ key', /\bAQ\.[A-Za-z0-9_\-]{30,}/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/], ['Private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/], ['Postgres URL with password', /postgres(?:ql)?:\/\/[^:\s\/]+:[^@\s]{6,}@/],
];
const ALLOW = [/^tests\//, /^scripts\/scan-secrets\.ts$/, /^docs\//, /\.example$/]; // tests contain deliberately fake key-shaped strings
const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean).filter(f => !/\.(png|jpe?g|ico|lock)$|package-lock\.json/.test(f));
let bad = 0;
for (const f of files) {
  if (ALLOW.some(r => r.test(f))) continue; let text = ''; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
  for (const [name, re] of PATTERNS) { const m = text.match(re); if (m) { bad++; console.error(`${f}: possible ${name} (${m[0].slice(0, 8)}…)`); } }
}
// A personal mailbox address must never reach the public repo, not even in tests or docs (no allow-list here).
for (const f of files) {
  let text = ''; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
  const m = text.match(/[A-Za-z0-9._%+-]+@(?:gmail|googlemail)\.com/i); if (m) { bad++; console.error(`${f}: personal mailbox address (${m[0].slice(0, 3)}…)`); }
}
if (bad) { console.error(`\n${bad} possible secret(s) found.`); process.exit(1); }
console.log(`Secret scan clean: ${files.length} tracked files checked.`);
