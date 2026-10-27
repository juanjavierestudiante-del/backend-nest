import 'reflect-metadata';

// Hosted Neon branches can add network latency to every query. Keep the
// production defaults (5 s / 2 s) but give the e2e transactions more room so
// slow links do not surface as spurious P2028 timeouts.
process.env.PRISMA_TX_TIMEOUT_MS ??= '30000';
process.env.PRISMA_TX_MAX_WAIT_MS ??= '10000';
