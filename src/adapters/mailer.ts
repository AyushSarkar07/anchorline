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
  private uidByMessageId = new Map<string, number>();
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
  async fetchUnseen(opts: { from?: string[] } = {}): Promise<InboundMail[]> {
    const c = this.client();
    await c.connect();
    const out: InboundMail[] = [];
    try {
      const lock = await c.getMailboxLock('INBOX');
      try {
        const from = (opts.from ?? []).filter(Boolean);
        const query: any = from.length === 0 ? { seen: false } : from.length === 1 ? { seen: false, from: from[0] } : { seen: false, or: from.map(f => ({ from: f })) };
        const uids = (await c.search(query, { uid: true })) || [];
        for (const uid of uids.slice(-50)) {
          const msg = await c.fetchOne(String(uid), { source: true }, { uid: true });
          if (!msg || !msg.source) continue;
          const p = await simpleParser(msg.source);
          const messageId = p.messageId || `<noid-${uid}@${this.cfg.imap.host}>`;
          this.uidByMessageId.set(messageId, uid);
          const from = p.from?.value?.[0]?.address ?? '';
          const auth = p.headers.get('authentication-results');
          out.push({ messageId, inReplyTo: typeof p.inReplyTo === 'string' ? p.inReplyTo : undefined, from, subject: p.subject ?? '', text: (p.text ?? '').slice(0, 20_000), date: p.date ?? new Date(), authResults: auth ? String(typeof auth === 'object' && 'text' in (auth as any) ? (auth as any).text : auth) : undefined });
        }
      } finally { lock.release(); }
    } finally { await c.logout().catch(() => {}); }
    return out;
  }
  async markSeen(messageId: string) {
    const uid = this.uidByMessageId.get(messageId);
    if (!uid) return;
    const c = this.client(); await c.connect();
    try { const lock = await c.getMailboxLock('INBOX'); try { await c.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }); } finally { lock.release(); } } finally { await c.logout().catch(() => {}); }
  }
}
