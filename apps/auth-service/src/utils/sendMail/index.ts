import nodemailer from 'nodemailer';
import ejs from 'ejs';
import path from 'path';

// In local development SMTP points at Mailpit (no credentials, web UI on
// :8025). In other environments set SMTP_SERVICE or SMTP_HOST/PORT plus
// SMTP_USER/SMTP_PASSWORD.
const smtpUser = process.env.SMTP_USER;
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST ?? 'localhost',
  port: Number(process.env.SMTP_PORT) || 1025,
  ...(process.env.SMTP_SERVICE && { service: process.env.SMTP_SERVICE }),
  ...(smtpUser && {
    auth: { user: smtpUser, pass: process.env.SMTP_PASSWORD },
  }),
});

const fromAddress =
  process.env.SMTP_FROM ?? smtpUser ?? 'no-reply@eshop.local';

// Render an EJS email template. The templates are build assets, copied
// next to the bundle (dist/.../assets), so they are found wherever the
// service runs, including in its container.
const renderEmailTemplate = async (
  templateName: string,
  data: Record<string, any>
): Promise<string> => {
  const templatePath = path.join(
    __dirname,
    'assets',
    'email-templates',
    `${templateName}.ejs`
  );
  return ejs.renderFile(templatePath, data);
};

export const sendEmail = async (
  to: string,
  templateName: string,
  subject: string,
  data: Record<string, any>
) => {
  const html = await renderEmailTemplate(templateName, data);
  await transporter.sendMail({ from: fromAddress, to, subject, html });
  return true;
};
