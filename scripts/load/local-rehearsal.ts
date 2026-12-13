// A bounded, synthetic local rehearsal. Never point this at staging or production.
const base = new URL(process.env.LOAD_BASE_URL ?? 'http://127.0.0.1:3001');
if (!['127.0.0.1', 'localhost'].includes(base.hostname) || base.protocol !== 'http:') throw new Error('Loopback HTTP only');
const durationMs = Math.min(30_000, Math.max(1_000, Number(process.env.LOAD_DURATION_MS ?? 10_000)));
const concurrency = Math.min(13, Math.max(1, Number(process.env.LOAD_CONCURRENCY ?? 13)));
const ownerToken = process.env.LOAD_OWNER_TOKEN;
const paths = ['/health', '/ready', ...(ownerToken ? ['/api/v1/owner/dashboard?from=2026-12-01&to=2026-12-01'] : [])];
const results = new Map<string, { timings: number[]; errors: number; requests: number }>(paths.map((path) => [path, { timings: [], errors: 0, requests: 0 }]));
const stopAt = Date.now() + durationMs;
await Promise.all(Array.from({ length: concurrency }, async (_, worker) => {
  let index = worker;
  while (Date.now() < stopAt) {
    const path = paths[index++ % paths.length]!;
    const record = results.get(path)!;
    record.requests++;
    const started = performance.now();
    try {
      const response = await fetch(new URL(path, base), { headers: path.startsWith('/api/') ? { Authorization: `Bearer ${ownerToken}` } : {}, signal: AbortSignal.timeout(5_000) });
      record.timings.push(performance.now() - started);
      if (response.status !== 200) record.errors++;
      await response.arrayBuffer();
    } catch { results.get(path)!.errors++; }
  }
}));
for (const [path, record] of results) {
  record.timings.sort((a, b) => a - b);
  const percentile = (p: number) => record.timings[Math.min(record.timings.length - 1, Math.floor(record.timings.length * p))] ?? null;
  process.stdout.write(JSON.stringify({ path, requests: record.requests, errors: record.errors, p50Ms: percentile(0.5), p95Ms: percentile(0.95), p99Ms: percentile(0.99) }) + '\n');
}
