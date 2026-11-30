import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { contactSchema, ContactSendError } from '../services/contact.js';

export function createContactRouter(send, { origins, limit = 5, logger = console } = {}) {
  const router = Router();
  router.post('/', rateLimit({windowMs:15*60*1000, limit, standardHeaders:'draft-8', legacyHeaders:false,
    message:{error:'Too many submissions. Please wait 15 minutes and try again.'}}), async (req,res) => {
    if (req.get('Origin') && !origins?.includes(req.get('Origin'))) return res.status(403).json({error:'Origin not allowed.'});
    const parsed = contactSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({error:'Please check all fields and their lengths.'});
    try {
      await send(parsed.data);
      res.status(200).json({success:true});
    } catch (error) {
      // Never pass Error objects, request data, or raw provider payloads to logs.
      const failure = error instanceof ContactSendError
        ? {stage:error.stage, ...error.details}
        : {stage:'gmail_api_send', reason:'unexpected_failure'};
      logger.error('Contact submission failed', failure);
      res.status(503).json({error:'Unable to send your message. Please try again.'});
    }
  });
  return router;
}
