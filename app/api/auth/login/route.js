import { NextResponse } from 'next/server';
import { getDB, safeUser } from '@/lib/db';
import { createSession } from '@/lib/auth';
import { authenticateUser } from '@/lib/session';
import { readJsonObject, validateLoginPayload } from '@/lib/validation';

export async function POST(req) {
  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });

  const validated = validateLoginPayload(parsed.data);
  if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });

  const { email, password } = validated.data;
  const user = authenticateUser(getDB().users, email, password);
  if (!user)
    return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
  await createSession(user);
  return NextResponse.json({ user: safeUser(user) });
}
