import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getUnreadCount } from '@/lib/notifications';
import { logSanitizedDbError } from '@/lib/pg-errors';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const user = await getSession();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const unreadCount = await getUnreadCount(user.id);
    return NextResponse.json({ unreadCount });
  } catch (err) {
    logSanitizedDbError('notifications-unread-count', err);
    return NextResponse.json({ unreadCount: 0 });
  }
}
