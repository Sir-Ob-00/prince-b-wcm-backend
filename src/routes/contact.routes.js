import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { contactSchema } from '../services/contact.js';

export function createContactRouter(send, { origins, limit = 5 } = {}) {
  const router = Router();
  router.post('/', rateLimit({windowMs:15*60*1000, limit, standardHeaders:'draft-8', legacyHeaders:false,
    message:{error:'Too many submissions. Please wait 15 minutes and try again.'}}), async (req,res) => {
    if (req.get('Origin') && !origins?.includes(req.get('Origin'))) return res.status(403).json({error:'Origin not allowed.'});
    const parsed = contactSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({error:'Please check all fields and their lengths.'});
    try {
      await send(parsed.data);
      res.status(200).json({success:true});
    } catch {
      // Do not log provider responses, credentials or visitor details.
      res.status(503).json({error:'Unable to send your message. Please try again.'});
    }
  });
  return router;
}
