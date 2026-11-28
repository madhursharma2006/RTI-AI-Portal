import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.ts';
import { logSanitizedDbError } from './pg-errors.js';

const { Pool } = pg;

const PRISMA_KEY = '__rtiAiPortalPrismaClient';
const POOL_KEY = '__rtiAiPortalPgPool';

export function parseBoundedInt(rawValue, fallback, min, max) {
  if (typeof rawValue !== 'string' || !rawValue.trim()) return fallback;
  const parsed = Number.parseInt(rawValue.trim(), 10);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

export function buildPgPoolConfig(connectionString) {
  return {
    connectionString,
    max: parseBoundedInt(process.env.PG_POOL_MAX, 10, 1, 50),
    idleTimeoutMillis: parseBoundedInt(process.env.PG_IDLE_TIMEOUT_MS, 30000, 1000, 300000),
    connectionTimeoutMillis: parseBoundedInt(process.env.PG_CONNECT_TIMEOUT_MS, 5000, 500, 60000),
    allowExitOnIdle: true,
  };
}

function createPrismaClient() {
  const connectionString = process.env.DATABASE_URL;
  if (typeof connectionString !== 'string' || !connectionString.trim()) {
    throw new Error('DATABASE_URL environment variable is not configured.');
  }

  const pool = new Pool(buildPgPoolConfig(connectionString));
  pool.on('error', (err) => {
    logSanitizedDbError('pool', err);
  });

  globalThis[POOL_KEY] = pool;
  const adapter = new PrismaPg(pool, {
    disposeExternalPool: true,
    onPoolError: (err) => logSanitizedDbError('adapter-pool', err),
  });
  return new PrismaClient({ adapter });
}

export function getPgPool() {
  if (!globalThis[POOL_KEY]) {
    getPrisma();
  }
  return globalThis[POOL_KEY];
}

export function getPrisma() {
  if (!globalThis[PRISMA_KEY]) {
    globalThis[PRISMA_KEY] = createPrismaClient();
  }
  return globalThis[PRISMA_KEY];
}

export async function disconnectPrisma() {
  const client = globalThis[PRISMA_KEY];
  const pool = globalThis[POOL_KEY];
  globalThis[PRISMA_KEY] = undefined;
  globalThis[POOL_KEY] = undefined;
  if (client) {
    await client.$disconnect();
  } else if (pool) {
    await pool.end();
  }
}
