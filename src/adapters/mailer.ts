import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import type { InboundMail, Mailer } from '@/lib/types';

export interface MailConfig {
  smtp: { host: string; port: number; user: string; pass: string; from: string; secure?: boolean };
  imap: { host: string; port: number; user: string; pass: string; secure?: boolean };
}

export function mailConfigFromEnv(env = process.env): MailConfig | null {
  const e = env;
  if (!e.SMTP_HOST || !e.SMTP_USER || !e.SMTP_PASS || !e.IMAP_HOST) return null;
  return {
    smtp: { host: e.SMTP_HOST, port: Number(e.SMTP_PORT ?? 465), user: e.SMTP_USER, pass: e.SMTP_PASS, from: e.MAIL_FROM || e.SMTP_USER, secure: (e.SMTP_SECURE ?? 'true') !== 'false' },
    imap: { host: e.IMAP_HOST, port: Number(e.IMAP_PORT ?? 993), user: e.IMAP_USER || e.SMTP_USER, pass: e.IMAP_PASS || e.SMTP_PASS, secure: (e.IMAP_SECURE ?? 'true') !== 'false' },
  };
}

export class SmtpImapMailer implements Mailer {
  private tx;
  private uidByMessageId = new Map<string, { uid: number; box: string }>();
  constructor(private cfg: MailConfig) {
    this.tx = nodemailer.createTransport({ host: cfg.smtp.host, port: cfg.smtp.port, secure: cfg.smtp.secure ?? cfg.smtp.port === 465, auth: { user: cfg.smtp.user, pass: cfg.smtp.pass }, connectionTimeout: 15_000, socketTimeout: 30_000 });
  }
  async send(m: { to: string; subject: string; text: string; html?: string; inReplyTo?: string }) {
    const info = await this.tx.sendMail({ from: this.cfg.smtp.from, to: m.to, subject: m.subject, text: m.text, html: m.html, ...(m.inReplyTo ? { inReplyTo: m.inReplyTo, references: m.inReplyTo } : {}) });
    return { messageId: String(info.messageId) };
  }
  private client() {
    return new ImapFlow({ host: this.cfg.imap.host, port: this.cfg.imap.port, secure: this.cfg.imap.secure ?? true, auth: { user: this.cfg.imap.user, pass: this.cfg.imap.pass }, logger: false });
  }
  async fetchUnseen(opts: { from?: string[]; knownIds?: Set<string> } = {}): Promise<InboundMail[]> {
    const c = this.client();
    await c.connect();
    const out: InboundMail[] = [];
    try {
      // A person opening the mail on a phone marks it Seen, and a relayed message can land in Spam, so look at the last few
      // days in the inbox AND the junk folder, not just unseen mail. Message-IDs already recorded are skipped without
      // downloading the body, which keeps this cheap on every tick.
      const boxes = ['INBOX']; const junk = (await c.list().catch(() => [])).find(b => b.specialUse === '\\Junk'); if (junk) boxes.push(junk.path);
      const since = new Date(Date.now() - 3 * 86_400_000); const from = (opts.from ?? []).filter(Boolean);
      for (const box of boxes) {
        const lock = await c.getMailboxLock(box);
        try {
          const query: any = from.length === 0 ? { since } : from.length === 1 ? { since, from: from[0] } : { since, or: from.map(f => ({ from: f })) };
          const uids = ((await c.search(query, { uid: true })) || []).slice(-50);
          // One round trip for every envelope, then download only the messages not already recorded.
          const knownUid = new Set<number>();
          if (uids.length && opts.knownIds?.size) for await (const h of c.fetch(uids.join(','), { envelope: true, uid: true }, { uid: true })) { const mid = h.envelope?.messageId; if (mid && opts.knownIds.has(mid)) knownUid.add(h.uid); }
          for (const uid of uids) {
            if (knownUid.has(uid)) continue;
            const msg = await c.fetchOne(String(uid), { source: true }, { uid: true });
            if (!msg || !msg.source) continue;
            const p = await simpleParser(msg.source);
            const messageId = p.messageId || `<noid-${box.replace(/[^A-Za-z0-9]/g, '')}-${uid}@${this.cfg.imap.host}>`;
            if (opts.knownIds?.has(messageId)) continue;
            this.uidByMessageId.set(messageId, { uid, box });
            const sender = p.from?.value?.[0]?.address ?? '';
            // The receiving server's own header is the top one; a sender can add more below it, so only the first is trusted.
            const rawAuth: any = p.headers.get('authentication-results'); const auth = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
            out.push({ messageId, inReplyTo: typeof p.inReplyTo === 'string' ? p.inReplyTo : undefined, from: sender, subject: p.subject ?? '', text: (p.text ?? '').slice(0, 20_000), date: p.date ?? new Date(), authResults: typeof auth === 'string' ? auth : auth ? JSON.stringify(auth) : undefined });
          }
        } finally { lock.release(); }
      }
    } finally { await c.logout().catch(() => {}); }
    return out;
  }
  async markSeen(messageId: string) {
    const hit = this.uidByMessageId.get(messageId);
    if (!hit) return;
    const c = this.client(); await c.connect();
    try { const lock = await c.getMailboxLock(hit.box); try { await c.messageFlagsAdd(String(hit.uid), ['\\Seen'], { uid: true }); } finally { lock.release(); } } finally { await c.logout().catch(() => {}); }
  }
}
