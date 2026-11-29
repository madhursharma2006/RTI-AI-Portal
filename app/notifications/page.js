'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Bell,
  CheckCheck,
  CheckCircle2,
  AlertTriangle,
  ArrowRightLeft,
  Clock,
  ExternalLink,
  RefreshCw,
  Inbox,
  Send
} from 'lucide-react';
import { fetchJson } from '@/lib/client-fetch';
import { buildLoginRedirectUrl } from '@/lib/redirect';
import { fmtDate } from '@/lib/utils';
import { useLanguage } from '@/components/LanguageProvider';

function getNotificationIcon(type) {
  switch (type) {
    case 'submission':
      return { Icon: Send, color: 'text-indigo-600 bg-indigo-50 border-indigo-200' };
    case 'status_change':
      return { Icon: CheckCircle2, color: 'text-emerald-600 bg-emerald-50 border-emerald-200' };
    case 'transfer':
      return { Icon: ArrowRightLeft, color: 'text-purple-600 bg-purple-50 border-purple-200' };
    case 'deadline':
      return { Icon: AlertTriangle, color: 'text-rose-600 bg-rose-50 border-rose-200' };
    default:
      return { Icon: Bell, color: 'text-slate-600 bg-slate-50 border-slate-200' };
  }
}

export default function NotificationsPage() {
  const { t } = useLanguage();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [filter, setFilter] = useState('all'); // 'all' | 'unread'
  const [markingId, setMarkingId] = useState(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [actionError, setActionError] = useState('');

  async function loadNotifications() {
    setLoading(true);
    setError('');
    setActionError('');
    try {
      const res = await fetchJson('/api/notifications');
      if (res.status === 401) {
        window.location.replace(buildLoginRedirectUrl('/notifications'));
        return;
      }
      if (!res.ok) {
        setError(res.error || 'Failed to load notifications.');
        return;
      }
      setNotifications(res.data?.notifications || []);
      setUnreadCount(res.data?.unreadCount || 0);
    } catch {
      setError('An unexpected error occurred while loading notifications.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadNotifications();
  }, []);

  async function handleMarkRead(id) {
    try {
      setMarkingId(id);
      setActionError('');
      const res = await fetchJson('/api/notifications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mark_read', id }),
      });
      if (res.ok) {
        setNotifications((prev) =>
          prev.map((n) => (n.id === id ? { ...n, read: true } : n))
        );
        setUnreadCount((c) =>
          typeof res.data?.unreadCount === 'number' ? res.data.unreadCount : Math.max(0, c - 1)
        );
      } else {
        setActionError(res.error || 'Could not mark notification as read.');
      }
    } catch {
      setActionError('Network error while updating notification.');
    } finally {
      setMarkingId(null);
    }
  }

  async function handleMarkAllRead() {
    try {
      setMarkingAll(true);
      setActionError('');
      const res = await fetchJson('/api/notifications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mark_all_read' }),
      });
      if (res.ok) {
        setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
        setUnreadCount(typeof res.data?.unreadCount === 'number' ? res.data.unreadCount : 0);
      } else {
        setActionError(res.error || 'Could not mark notifications as read.');
      }
    } catch {
      setActionError('Network error while updating notifications.');
    } finally {
      setMarkingAll(false);
    }
  }

  const filtered = notifications.filter((n) => (filter === 'unread' ? !n.read : true));

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12">
        <div className="grid place-items-center py-20">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-indigo-200 border-t-indigo-600" />
          <p className="mt-3 text-sm text-slate-500">Loading notifications...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <div className="card p-8">
          <AlertTriangle size={36} className="mx-auto text-rose-500" />
          <h2 className="mt-4 text-xl font-bold text-slate-800">Unable to load notifications</h2>
          <p className="mt-2 text-sm text-slate-500">{error}</p>
          <button onClick={loadNotifications} className="btn mt-6 bg-indigo-600 text-white">
            <RefreshCw size={16} />
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      {/* Header */}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-black text-slate-900">
              {t('notifications') || 'Notifications'}
            </h1>
            {unreadCount > 0 && (
              <span className="rounded-full bg-rose-600 px-2.5 py-0.5 text-xs font-bold text-white">
                {unreadCount} unread
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Real-time updates regarding your filed RTI requests and statutory deadlines.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {unreadCount > 0 && (
            <button
              onClick={handleMarkAllRead}
              disabled={markingAll}
              className="btn btn-ghost text-xs text-indigo-600 hover:text-indigo-800"
            >
              <CheckCheck size={16} />
              {markingAll ? 'Marking...' : t('markAllRead') || 'Mark all as read'}
            </button>
          )}
          <button
            onClick={loadNotifications}
            className="btn btn-ghost p-2 text-slate-500 hover:text-slate-800"
            title="Refresh"
            aria-label="Refresh"
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </div>

      {/* Filter Tabs */}
      {actionError && (
        <p className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
          {actionError}
        </p>
      )}
      <div className="mb-6 flex gap-2 border-b border-slate-200 pb-3">
        <button
          onClick={() => setFilter('all')}
          className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition ${
            filter === 'all'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          All ({notifications.length})
        </button>
        <button
          onClick={() => setFilter('unread')}
          className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition ${
            filter === 'unread'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Unread ({unreadCount})
        </button>
      </div>

      {/* Notifications List */}
      {filtered.length === 0 ? (
        <div className="card grid place-items-center p-12 text-center">
          <Inbox size={40} className="text-slate-300" />
          <p className="mt-3 text-base font-semibold text-slate-700">
            {filter === 'unread' ? 'No unread notifications' : t('noNotifications') || 'No notifications yet'}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            You will receive updates here whenever your applications progress or require attention.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => {
            const { Icon, color } = getNotificationIcon(item.type);
            return (
              <div
                key={item.id}
                className={`card transition p-4 sm:p-5 flex gap-4 items-start ${
                  !item.read ? 'bg-indigo-50/40 border-indigo-200' : 'bg-white'
                }`}
              >
                <div className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border ${color}`}>
                  <Icon size={18} />
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">
                      {item.title}
                    </h3>
                    <span className="text-xs text-slate-400">
                      {fmtDate(item.createdAt)}
                    </span>
                  </div>

                  <p className="mt-1 text-sm text-slate-600 leading-relaxed">
                    {item.message}
                  </p>

                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    {item.applicationId && (
                      <Link
                        href={`/application/${item.applicationId}`}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800 hover:underline"
                      >
                        <span>View Application ({item.applicationId})</span>
                        <ExternalLink size={13} />
                      </Link>
                    )}

                    {!item.read && (
                      <button
                        onClick={() => handleMarkRead(item.id)}
                        disabled={markingId === item.id}
                        className="text-xs font-medium text-slate-500 hover:text-slate-800"
                      >
                        {markingId === item.id ? 'Marking...' : 'Mark as read'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
