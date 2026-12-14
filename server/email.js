import { config } from './config.js';

export async function sendVerificationEmail(email, code) {
  if (!config.resendKey) return { delivered: false, devCode: code };
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.resendKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from: config.mailFrom,
        to: [email],
        subject: 'Your chattables verification code',
        text: `Your chattables verification code is ${code}.\n\nIt expires in 15 minutes. If you did not ask for this, ignore this email.`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    return { delivered: res.ok, devCode: null };
  } catch {
    return { delivered: false, devCode: null, error: 'Could not send the email right now.' };
  }
}
