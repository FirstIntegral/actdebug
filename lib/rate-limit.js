'use strict';

const GLOBAL_KEY = '__global__';

function createRateLimiter({ windowMs = 60_000, max = 300 } = {}) {
  const buckets = new Map();

  return function rateLimit(key) {
    const now = Date.now();
    const bucket = buckets.get(key) || { count: 0, reset: now + windowMs };
    if (now > bucket.reset) {
      bucket.count = 0;
      bucket.reset = now + windowMs;
    }
    bucket.count += 1;
    buckets.set(key, bucket);
    return bucket.count <= max;
  };
}

function createCompositeLimiter(specs) {
  const limiters = specs.map((spec) => ({
    ...spec,
    check: createRateLimiter(spec),
  }));

  return function allow(req) {
    const keys = [GLOBAL_KEY, req.ip || 'local'];
    for (const limiter of limiters) {
      if (limiter.match && !limiter.match(req)) continue;
      for (const key of keys) {
        if (!limiter.check(key)) return false;
      }
    }
    return true;
  };
}

const EXPENSIVE_RE = /\/api\/sessions\/[^/]+\/(step|run|run-from|continue)$/;

const allowRequest = createCompositeLimiter([
  { windowMs: 60_000, max: 400 },
  {
    windowMs: 60_000,
    max: 40,
    match: (req) => req.method === 'POST' && EXPENSIVE_RE.test(req.path),
  },
]);

module.exports = {
  GLOBAL_KEY,
  createRateLimiter,
  createCompositeLimiter,
  allowRequest,
};