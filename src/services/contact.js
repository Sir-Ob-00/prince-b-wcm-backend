import { z } from 'zod';

export const contactSchema = z.object({
  name: z.string().trim().min(1).max(100).regex(/^[^\r\n\x00-\x1f\x7f]+$/),
  phone: z.string().trim().min(7).max(40).regex(/^\+?[0-9 ().-]+$/).refine(v => v.replace(/\D/g, '').length >= 7),
  email: z.string().trim().max(254).email().regex(/^[^\r\n]+$/),
  message: z.string().trim().min(1).max(5000).regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+$/),
}).strict();

// Only explicitly selected metadata crosses the provider/logging boundary.
const googleCodes = new Set([
  'invalid_request', 'invalid_client', 'invalid_grant', 'unauthorized_client',
  'unsupported_grant_type', 'invalid_scope', 'access_denied', 'admin_policy_enforced',
  'org_internal', 'invalid_rapt', 'UNAUTHENTICATED', 'PERMISSION_DENIED',
  'RESOURCE_EXHAUSTED', 'INVALID_ARGUMENT', 'FAILED_PRECONDITION', 'NOT_FOUND',
  'INTERNAL', 'UNAVAILABLE', 'DEADLINE_EXCEEDED', 'UNKNOWN',
  'authError', 'forbidden', 'insufficientPermissions', 'rateLimitExceeded',
  'userRateLimitExceeded', 'dailyLimitExceeded', 'quotaExceeded', 'backendError',
]);
export class ContactSendError extends Error {
  constructor(stage, details = {}) {
    super('Contact delivery unavailable');
    this.stage = stage;
    this.details = details;
  }
}
async function googleResponse(response, stage) {
  let data;
  try { data = await response.json(); }
  catch { throw new ContactSendError(stage, {reason:'invalid_response', httpStatus:response.status}); }
  if (!response.ok) {
    const details = {httpStatus:response.status};
    if (Number.isInteger(data?.error?.code)) details.googleCode = data.error.code;
    const code = typeof data?.error === 'string' ? data.error : data?.error?.status;
    if (googleCodes.has(code)) details.googleError = code;
    const reason = data?.error?.errors?.[0]?.reason;
    if (googleCodes.has(reason)) details.googleReason = reason;
    throw new ContactSendError(stage, details);
  }
  return data;
}
async function atStage(stage, operation) {
  try { return await operation(); }
  catch (error) {
    if (error instanceof ContactSendError) throw error;
    throw new ContactSendError(stage, {reason:
      ['TimeoutError', 'AbortError'].includes(error?.name) ? 'timeout' : 'request_failed'});
  }
}

export function createGmailSender({ clientId, clientSecret, refreshToken, from, to, fetchImpl = fetch, now = Date.now }) {
  let token, expires = 0, refreshing;
  async function accessToken() {
    if (token && now() < expires) return token;
    if (!refreshing) refreshing = atStage('oauth_token_refresh', async () => {
      const response = await fetchImpl('https://oauth2.googleapis.com/token', {
        method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({client_id:clientId, client_secret:clientSecret, refresh_token:refreshToken, grant_type:'refresh_token'}),
        signal:AbortSignal.timeout(10000),
      });
      const data = await googleResponse(response, 'oauth_token_refresh');
      if (typeof data?.access_token !== 'string' || !(data.expires_in > 60)) throw new ContactSendError('oauth_token_refresh', {reason:'invalid_response'});
      token = data.access_token;
      expires = now() + (data.expires_in - 60) * 1000;
      return token;
    }).finally(() => { refreshing = undefined; });
    return refreshing;
  }
  return async function send(inquiry) {
    const missing = Object.entries({GOOGLE_CLIENT_ID:clientId, GOOGLE_CLIENT_SECRET:clientSecret,
      GOOGLE_REFRESH_TOKEN:refreshToken, GMAIL_FROM:from, CONTACT_EMAIL_TO:to})
      .filter(([, value]) => typeof value !== 'string' || !value.trim()).map(([key]) => key);
    if (missing.length) throw new ContactSendError('configuration', {missingVariables:missing});
    if (!z.email().safeParse(from).success) throw new ContactSendError('configuration', {reason:'invalid_GMAIL_FROM'});
    if (!z.email().safeParse(to).success) throw new ContactSendError('configuration', {reason:'invalid_CONTACT_EMAIL_TO'});
    const body = `New website inquiry\n\nName: ${inquiry.name}\nEmail: ${inquiry.email}\nPhone: ${inquiry.phone}\n\nMessage:\n${inquiry.message}`;
    const mime = [
      `From: ${from}`, `To: ${to}`, `Reply-To: ${inquiry.email}`,
      'Subject: Prince B Realty website enquiry', 'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
      Buffer.from(body).toString('base64').match(/.{1,76}/g).join('\r\n'),
    ].join('\r\n');
    const access = await accessToken();
    return atStage('gmail_api_send', async () => {
      const response = await fetchImpl('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method:'POST', headers:{Authorization:`Bearer ${access}`, 'Content-Type':'application/json'},
        body:JSON.stringify({raw:Buffer.from(mime).toString('base64url')}), signal:AbortSignal.timeout(15000),
      });
      if (response.status === 401) { token = undefined; expires = 0; }
      // Never retry a send automatically: an uncertain response may already have sent mail.
      const data = await googleResponse(response, 'gmail_api_send');
      if (!data?.id) throw new ContactSendError('gmail_api_send', {reason:'invalid_response'});
    });
  };
}
