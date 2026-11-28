import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.ts';

const PRISMA_KEY = '__rtiAiPortalPrismaClient';

function createPrismaClient() {
  const connectionString = process.env.DATABASE_URL;
  if (typeof connectionString !== 'string' || !connectionString.trim()) {
    throw new Error('DATABASE_URL environment variable is not configured.');
  }

  const adapter = new PrismaPg({ connectionString });
  return new PrismaClient({ adapter });
}

export function getPrisma() {
  if (!globalThis[PRISMA_KEY]) {
    globalThis[PRISMA_KEY] = createPrismaClient();
  }
  return globalThis[PRISMA_KEY];
}
