import test from "node:test";
import assert from "node:assert/strict";
import { sendMail } from "../src/services/emailService.js";

const message = { to: "kindle@example.org", subject: "A book", text: "Attached.", attachments: [{ filename: "b.epub", path: "/tmp/b.epub" }] };

test("with MailGeek configured, mail goes through it and SMTP is not touched", async () => {
  const calls = [];
  const client = {
    configured: () => true,
    send: async (m) => {
      calls.push(m);
      return { sent: true, messageId: "<1@mailgeek>" };
    },
  };
  const out = await sendMail(message, { client });
  assert.deepEqual(out, { sent: true, messageId: "<1@mailgeek>", via: "mailgeek" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].to, "kindle@example.org");
  assert.equal(calls[0].fromName, "BookGeek");
  assert.deepEqual(calls[0].attachments, message.attachments);
});

test("a MailGeek failure is thrown, never reported as sent and never retried over SMTP", async () => {
  const client = { configured: () => true, send: async () => { throw new Error("upstream said no"); } };
  await assert.rejects(sendMail(message, { client }), /upstream said no/);
});

test("with neither MailGeek nor SMTP configured, it says so", async () => {
  for (const k of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_FROM_EMAIL"]) delete process.env[k];
  const out = await sendMail(message, { client: { configured: () => false } });
  assert.deepEqual(out, { sent: false, reason: "smtp_not_configured" });
});
