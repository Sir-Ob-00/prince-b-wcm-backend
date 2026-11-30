const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_STALE_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const FAILURE_RETRY_DELAY_MS = 5 * 60 * 1000;
const PROVIDER_TIMEOUT_MS = 5 * 1000;
const SOURCE = 'currencyapi.com';

export class ExchangeRateUnavailableError extends Error {
  constructor() {
    super('No usable GHS to USD exchange rate is available.');
    this.name = 'ExchangeRateUnavailableError';
  }
}

export function createExchangeRateService({
  apiKey,
  fetchImpl = globalThis.fetch,
  now = Date.now,
  cacheTtlMs = CACHE_TTL_MS,
  maxStaleAgeMs = MAX_STALE_AGE_MS,
  failureRetryDelayMs = FAILURE_RETRY_DELAY_MS,
  timeoutMs = PROVIDER_TIMEOUT_MS,
} = {}) {
  let cachedRate = null;
  let refreshPromise = null;
  let lastFailureAt = null;

  const staleRateOrThrow = (currentTime) => {
    if (!cachedRate) throw new ExchangeRateUnavailableError();
    const effectiveTime = cachedRate.asOf
      ? Date.parse(cachedRate.asOf)
      : Date.parse(cachedRate.fetchedAt);
    if (currentTime - effectiveTime > maxStaleAgeMs) {
      throw new ExchangeRateUnavailableError();
    }
    return {
      base: cachedRate.base,
      quote: cachedRate.quote,
      rate: cachedRate.rate,
      asOf: cachedRate.asOf,
      fetchedAt: cachedRate.fetchedAt,
      source: cachedRate.source,
      stale: true,
    };
  };

  const refresh = async () => {
    try {
      if (typeof apiKey !== 'string' || !apiKey.trim()) {
        throw new Error('CURRENCYAPI_KEY is not configured.');
      }

      const url = new URL('https://api.currencyapi.com/v3/latest');
      url.searchParams.set('base_currency', 'GHS');
      url.searchParams.set('currencies', 'USD');
      url.searchParams.set('shape', 'compact');

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      let response;
      let payload;
      try {
        response = await fetchImpl(url, {
          headers: { apikey: apiKey },
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`CurrencyAPI returned HTTP ${response.status}.`);
        }
        payload = await response.json();
      } finally {
        clearTimeout(timeout);
      }

      if (payload?.meta?.base_currency !== 'GHS') {
        throw new Error('CurrencyAPI returned an unexpected base currency.');
      }
      const rateValue = payload?.data?.USD;
      const rate = typeof rateValue === 'number' ? rateValue : rateValue?.value;
      if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
        throw new Error('CurrencyAPI returned an invalid USD rate.');
      }

      const providerTimestamp = payload?.meta?.last_updated_at;
      const asOf = typeof providerTimestamp === 'string' &&
        Number.isFinite(Date.parse(providerTimestamp))
        ? providerTimestamp
        : null;
      const fetchedAtMs = now();
      cachedRate = {
        base: 'GHS',
        quote: 'USD',
        rate,
        asOf,
        fetchedAt: new Date(fetchedAtMs).toISOString(),
        source: SOURCE,
        stale: false,
        expiresAt: fetchedAtMs + cacheTtlMs,
      };
      lastFailureAt = null;
      return {
        base: cachedRate.base,
        quote: cachedRate.quote,
        rate: cachedRate.rate,
        asOf: cachedRate.asOf,
        fetchedAt: cachedRate.fetchedAt,
        source: cachedRate.source,
        stale: false,
      };
    } catch (error) {
      lastFailureAt = now();
      throw error;
    }
  };

  const getRate = async () => {
    const currentTime = now();
    if (cachedRate && currentTime < cachedRate.expiresAt) {
      return {
        base: cachedRate.base,
        quote: cachedRate.quote,
        rate: cachedRate.rate,
        asOf: cachedRate.asOf,
        fetchedAt: cachedRate.fetchedAt,
        source: cachedRate.source,
        stale: false,
      };
    }
    if (!refreshPromise && lastFailureAt !== null &&
        currentTime - lastFailureAt < failureRetryDelayMs) {
      return staleRateOrThrow(currentTime);
    }

    if (!refreshPromise) refreshPromise = refresh();
    const currentRefresh = refreshPromise;
    try {
      return await currentRefresh;
    } catch {
      return staleRateOrThrow(now());
    } finally {
      if (refreshPromise === currentRefresh) refreshPromise = null;
    }
  };

  return { getRate };
}
