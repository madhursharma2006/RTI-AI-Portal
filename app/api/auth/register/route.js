import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { getDB, saveDB, safeUser } from '@/lib/db';
import { createSession } from '@/lib/auth';
import { readJsonObject, validateRegisterPayload } from '@/lib/validation';

export async function POST(req) {
  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });

  const validated = validateRegisterPayload(parsed.data);
  if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });

  const { name, email, password } = validated.data;

  const db = getDB();
  if (db.users.some((u) => u.email === email))
    return NextResponse.json({ error: 'Email already registered.' }, { status: 409 });

  const user = { id: 'u_' + Date.now().toString(36), name, email, role: 'citizen', passwordHash: bcrypt.hashSync(password, 10) };
  db.users.push(user);
  saveDB(db);
  await createSession(user);
  return NextResponse.json({ user: safeUser(user) });
}
