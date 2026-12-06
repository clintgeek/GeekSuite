import nodemailer from "nodemailer";
import { createMailClient } from "@geeksuite/mail";

// BookGeek's mail goes through MailGeek (apps/mailgeek) when MAILGEEK_URL and
// MAILGEEK_KEY are set: one relay for the suite, and no mailbox password in
// this app. Until those are set it sends the way it always has, straight to
// the SMTP_* account, so switching is one env change and reversible. Once
// MailGeek has carried Kindle mail for a while, the SMTP_* path and the
// nodemailer dependency can go.

const mailgeek = createMailClient();

let cachedTransport = null;

function getTransport() {
  if (cachedTransport) return cachedTransport;

  const { SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, SMTP_FROM_EMAIL } = process.env;
  if (!SMTP_HOST || !SMTP_PORT || !SMTP_USER || !SMTP_PASS || !SMTP_FROM_EMAIL) {
    console.warn("SMTP not fully configured; email sending disabled.");
    return null;
  }

  const secure = String(SMTP_SECURE).toLowerCase() === "true";
  const port = Number(SMTP_PORT) || 587;

  cachedTransport = nodemailer.createTransport({
    host: SMTP_HOST,
    port,
    secure,
    auth: {
      user: SMTP_USER,
      pass: SMTP_PASS,
    },
  });

  return cachedTransport;
}

export async function sendMail({ to, subject, text, html, attachments }, { client = mailgeek } = {}) {
  if (client.configured()) {
    // Throws when the message did not leave, exactly as the SMTP path does;
    // the callers already turn that into "not sent".
    const result = await client.send({
      to,
      subject,
      text,
      html,
      attachments: attachments || [],
      fromName: "BookGeek",
      tag: "kindle",
    });
    return { sent: true, messageId: result.messageId, via: "mailgeek" };
  }

  const transport = getTransport();
  if (!transport) {
    console.warn("sendMail called but SMTP transport is not available");
    return { sent: false, reason: "smtp_not_configured" };
  }

  const info = await transport.sendMail({
    from: process.env.SMTP_FROM_EMAIL,
    to,
    subject,
    text,
    html,
    attachments: attachments || [],
  });

  return { sent: true, messageId: info.messageId, via: "smtp" };
}
