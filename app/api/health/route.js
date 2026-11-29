import { NextResponse } from 'next/server';
import { getPrisma } from '@/lib/prisma';
import { isAiConfigured } from '@/lib/ai';
import { logSanitizedDbError } from '@/lib/pg-errors';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const prisma = getPrisma();
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json(
      {
        status: 'ok',
        database: 'connected',
        aiConfigured: isAiConfigured(),
        timestamp: new Date().toISOString(),
      },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
      }
    );
  } catch (err) {
    logSanitizedDbError('health-check', err);
    return NextResponse.json(
      {
        status: 'degraded',
        database: 'unavailable',
        timestamp: new Date().toISOString(),
      },
      {
        status: 503,
        headers: { 'Cache-Control': 'no-store' },
      }
    );
  }
}
