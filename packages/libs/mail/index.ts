import nodemailer from 'nodemailer';

export type Email = { to: string; subject: string; text: string; html: string };

export type Mailer = { send: (email: Email) => Promise<void> };

export type SmtpConfig = {
  SMTP_HOST: string;
  SMTP_PORT: number;
  SMTP_SERVICE?: string;
  SMTP_USER?: string;
  SMTP_PASSWORD?: string;
  SMTP_FROM: string;
};

// Sends over SMTP. Locally that is Mailpit, which keeps every message for
// reading at http://localhost:8025 and delivers nothing. Empty variables
// (as in .env.example) count as unset.
export const createMailer = (config: SmtpConfig): Mailer => {
  const user = config.SMTP_USER || undefined;
  const transport = nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    ...(config.SMTP_SERVICE && { service: config.SMTP_SERVICE }),
    ...(user && { auth: { user, pass: config.SMTP_PASSWORD } }),
  });
  return {
    async send(email) {
      await transport.sendMail({ from: config.SMTP_FROM, ...email });
    },
  };
};

const entities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

// For text that came from users (product titles, names) going into HTML.
export const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => entities[c]);
