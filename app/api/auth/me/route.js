import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { safeUser } from '@/lib/pg-repo';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const user = await getSession();
    return NextResponse.json({ user: safeUser(user) });
  } catch {
    return NextResponse.json({ error: 'Unable to verify session.' }, { status: 500 });
  }
}
