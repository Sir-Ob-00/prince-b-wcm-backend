import express from 'express';
import { ExchangeRateUnavailableError } from '../services/exchange-rate.js';

export function createExchangeRatesRouter(rateService) {
  const router = express.Router();
  router.get('/ghs-usd', async (req, res, next) => {
    try {
      res.json(await rateService.getRate());
    } catch (error) {
      if (error instanceof ExchangeRateUnavailableError) {
        return res.status(503).json({ error: 'Exchange rate temporarily unavailable.' });
      }
      return next(error);
    }
  });
  return router;
}
