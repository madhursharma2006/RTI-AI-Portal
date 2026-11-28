import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { getDB, safeUser } from '@/lib/db';
import { createSession } from '@/lib/auth';
import { readJsonObject, validateLoginPayload } from '@/lib/validation';

export async function POST(req) {
  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });

  const validated = validateLoginPayload(parsed.data);
  if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });

  const { email, password } = validated.data;
  const user = getDB().users.find((u) => u.email === email);
  if (!user || !bcrypt.compareSync(password, user.passwordHash))
    return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
  await createSession(user);
  return NextResponse.json({ user: safeUser(user) });
}
