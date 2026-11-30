import { z } from 'zod';

export const contactSchema = z.object({
  name: z.string().trim().min(1).max(100).regex(/^[^\r\n\x00-\x1f\x7f]+$/),
  phone: z.string().trim().min(7).max(40).regex(/^\+?[0-9 ().-]+$/).refine(v => v.replace(/\D/g, '').length >= 7),
  email: z.string().trim().max(254).email().regex(/^[^\r\n]+$/),
  message: z.string().trim().min(1).max(5000).regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+$/),
}).strict();

export function createGmailSender({ clientId, clientSecret, refreshToken, from, fetchImpl = fetch, now = Date.now }) {
  let token, expires = 0, refreshing;
  async function accessToken() {
    if (token && now() < expires) return token;
    if (!refreshing) refreshing = (async () => {
      const response = await fetchImpl('https://oauth2.googleapis.com/token', {
        method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({client_id:clientId, client_secret:clientSecret, refresh_token:refreshToken, grant_type:'refresh_token'}),
        signal:AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error('Gmail unavailable');
      const data = await response.json();
      if (!data.access_token || !(data.expires_in > 60)) throw new Error('Gmail unavailable');
      token = data.access_token;
      expires = now() + (data.expires_in - 60) * 1000;
      return token;
    })().finally(() => { refreshing = undefined; });
    return refreshing;
  }
  return async function send(inquiry) {
    if (!clientId || !clientSecret || !refreshToken || !z.email().safeParse(from).success) throw new Error('Gmail unavailable');
    const body = `Name: ${inquiry.name}\nPhone: ${inquiry.phone}\nEmail: ${inquiry.email}\n\nMessage:\n${inquiry.message}`;
    const mime = [
      `From: ${from}`, 'To: info@princebrealty.com', `Reply-To: ${inquiry.email}`,
      'Subject: Prince B Realty website enquiry', 'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
      Buffer.from(body).toString('base64').match(/.{1,76}/g).join('\r\n'),
    ].join('\r\n');
    const response = await fetchImpl('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method:'POST', headers:{Authorization:`Bearer ${await accessToken()}`, 'Content-Type':'application/json'},
      body:JSON.stringify({raw:Buffer.from(mime).toString('base64url')}), signal:AbortSignal.timeout(15000),
    });
    if (response.status === 401) { token = undefined; expires = 0; }
    // Never retry a send automatically: an uncertain response may already have sent mail.
    if (!response.ok || !(await response.json()).id) throw new Error('Gmail unavailable');
  };
}
