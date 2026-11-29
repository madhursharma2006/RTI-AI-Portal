import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getNotifications, getUnreadCount, markRead, markAllRead } from '@/lib/notifications';
import { readJsonObject } from '@/lib/validation';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { logSanitizedDbError } from '@/lib/pg-errors';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const user = await getSession();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const notifications = await getNotifications(user.id);
    const unreadCount = await getUnreadCount(user.id);

    return NextResponse.json({ notifications, unreadCount });
  } catch (err) {
    logSanitizedDbError('notifications-get', err);
    return NextResponse.json({ error: 'Unable to load notifications.' }, { status: 500 });
  }
}

export async function PATCH(req) {
  try {
    const user = await getSession();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const limited = enforceRateLimit(req, RATE_LIMITS.generalWrite, { scopeKey: `user:${user.id}` });
    if (limited) return limited;

    const parsed = await readJsonObject(req);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    }

    const { action, id } = parsed.data;

    if (action === 'mark_all_read') {
      await markAllRead(user.id);
    } else if (action === 'mark_read' && typeof id === 'string') {
      await markRead(id, user.id);
    } else {
      return NextResponse.json({ error: 'Invalid action.' }, { status: 400 });
    }

    const unreadCount = await getUnreadCount(user.id);
    return NextResponse.json({ success: true, unreadCount });
  } catch (err) {
    logSanitizedDbError('notifications-patch', err);
    return NextResponse.json({ error: 'Unable to update notifications.' }, { status: 500 });
  }
}
