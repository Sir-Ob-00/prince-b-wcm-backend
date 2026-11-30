import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import {
  createExchangeRateService,
  ExchangeRateUnavailableError,
} from '../src/services/exchange-rate.js';
import { createExchangeRatesRouter } from '../src/routes/exchange-rates.routes.js';

const hour = 60 * 60 * 1000;
const providerResponse = (rate = 0.08, asOf = '2026-11-30T00:00:00Z') => ({
  meta: { base_currency: 'GHS', last_updated_at: asOf },
  data: { USD: rate },
});
const jsonResponse = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

test('fetches USD per GHS and caches the result for 24 hours', async () => {
  let currentTime = Date.UTC(2026, 10, 30, 12);
  let requestUrl;
  let requestOptions;
  let calls = 0;
  const service = createExchangeRateService({
    apiKey: 'test-key',
    now: () => currentTime,
    fetchImpl: async (url, options) => {
      calls += 1;
      requestUrl = new URL(url);
      requestOptions = options;
      return jsonResponse(providerResponse(0.08));
    },
  });

  const first = await service.getRate();
  currentTime += 23 * hour;
  const cached = await service.getRate();

  assert.equal(requestUrl.searchParams.get('base_currency'), 'GHS');
  assert.equal(requestUrl.searchParams.get('currencies'), 'USD');
  assert.equal(requestOptions.headers.apikey, 'test-key');
  assert.equal(calls, 1);
  assert.deepEqual(first, {
    base: 'GHS',
    quote: 'USD',
    rate: 0.08,
    asOf: '2026-11-30T00:00:00Z',
    fetchedAt: '2026-11-30T12:00:00.000Z',
    source: 'currencyapi.com',
    stale: false,
  });
  assert.equal(cached.rate, 0.08);
  assert.equal(cached.stale, false);

  currentTime += 2 * hour;
  await service.getRate();
  assert.equal(calls, 2);
});

test('concurrent cache misses share one provider refresh', async () => {
  let releaseFetch;
  let calls = 0;
  const service = createExchangeRateService({
    apiKey: 'test-key',
    fetchImpl: () => {
      calls += 1;
      return new Promise(resolve => { releaseFetch = resolve; });
    },
  });

  const first = service.getRate();
  const second = service.getRate();
  assert.equal(calls, 1);
  releaseFetch(jsonResponse(providerResponse()));
  const results = await Promise.all([first, second]);
  assert.equal(results[0].rate, 0.08);
  assert.equal(results[1].rate, 0.08);
  assert.equal(calls, 1);
});

test('returns a null effective timestamp when the provider omits it', async () => {
  const service = createExchangeRateService({
    apiKey: 'test-key',
    now: () => Date.UTC(2026, 10, 30, 12),
    fetchImpl: async () => jsonResponse(providerResponse(0.08, null)),
  });

  const result = await service.getRate();
  assert.equal(result.asOf, null);
  assert.equal(result.fetchedAt, '2026-11-30T12:00:00.000Z');
});

test('serves a bounded stale rate after provider failure, then rejects it when too old', async () => {
  let currentTime = Date.UTC(2026, 10, 30, 12);
  let calls = 0;
  const service = createExchangeRateService({
    apiKey: 'test-key',
    now: () => currentTime,
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return jsonResponse(providerResponse());
      throw new Error('provider unavailable');
    },
  });

  const fresh = await service.getRate();
  currentTime += 25 * hour;
  const stale = await service.getRate();
  assert.equal(stale.rate, fresh.rate);
  assert.equal(stale.fetchedAt, fresh.fetchedAt);
  assert.equal(stale.stale, true);

  currentTime += 7 * 24 * hour;
  await assert.rejects(service.getRate(), ExchangeRateUnavailableError);
});

test('times out provider requests and returns HTTP 503 when no rate is usable', async () => {
  const timedOutService = createExchangeRateService({
    apiKey: 'test-key',
    timeoutMs: 5,
    fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    }),
  });
  await assert.rejects(timedOutService.getRate(), ExchangeRateUnavailableError);

  const unavailableService = createExchangeRateService({
    apiKey: 'test-key',
    fetchImpl: async () => jsonResponse({}, 502),
  });
  const app = express();
  app.use('/api/v1/exchange-rates', createExchangeRatesRouter(unavailableService));
  const response = await request(app).get('/api/v1/exchange-rates/ghs-usd').expect(503);
  assert.deepEqual(response.body, { error: 'Exchange rate temporarily unavailable.' });
});
