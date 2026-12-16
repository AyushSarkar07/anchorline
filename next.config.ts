import type { NextConfig } from 'next';
const config: NextConfig = {
  serverExternalPackages: ['pg', '@electric-sql/pglite', 'nodemailer', 'imapflow', 'mailparser'],
  poweredByHeader: false,
};
export default config;
