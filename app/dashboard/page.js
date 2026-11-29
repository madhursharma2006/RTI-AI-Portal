
'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  FilePlus2,
  Inbox,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ArrowRight,
  Search,
  RefreshCw,
  ArrowUpDown,
  Bell,
  Scale
} from 'lucide-react';

import StatusBadge from '@/components/StatusBadge';
import Counter from '@/components/Counter';
import { getDepartment } from '@/lib/departments';
import { fetchJson } from '@/lib/client-fetch';
import { buildLoginRedirectUrl } from '@/lib/redirect';
import { fmtDate, daysLeft } from '@/lib/utils';
import { useLanguage } from '@/components/LanguageProvider';

function Stat({ icon: Icon, label, value, color }) {
  return (
    <div className="card card-hover flex items-center gap-4 p-5">
      <span className={`grid h-12 w-12 place-items-center rounded-2xl ${color}`}>
        <Icon size={22} />
      </span>

      <div>
        <p className="text-2xl font-extrabold">
          <Counter to={value} duration={900} />
        </p>
        <p className="text-xs text-slate-500">{label}</p>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { t } = useLanguage();

  const [me, setMe] = useState(null);
  const [list, setList] = useState(null);
  const [f, setF] = useState('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('newest');
  const [error, setError] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);

  async function loadDashboard() {
    setError('');
    const [meOut, listOut, notifOut] = await Promise.all([
      fetchJson('/api/auth/me'),
      fetchJson('/api/rti'),
      fetchJson('/api/notifications/unread-count'),
    ]);

    if (listOut.status === 401 || meOut.status === 401 || (meOut.ok && !meOut.data?.user)) {
      window.location.replace(buildLoginRedirectUrl('/dashboard'));
      return;
    }

    if (!meOut.ok || !listOut.ok) {
      setError(listOut.error || meOut.error || 'Unable to load dashboard data.');
      return;
    }

    if (!meOut.data?.user || !Array.isArray(listOut.data?.records)) {
      setError('Invalid dashboard response.');
      return;
    }

    setMe(meOut.data.user);
    setList(listOut.data.records);
    setUnreadCount(notifOut.ok ? notifOut.data?.unreadCount || 0 : 0);
  }

  useEffect(() => {
    loadDashboard();
  }, []);

  if (error) {
    return (
      <div className="card mx-auto max-w-lg p-10 text-center">
        <AlertTriangle size={36} className="mx-auto text-rose-500" />

        <h2 className="mt-4 text-xl font-bold">
          {t('unableToLoadDashboard')}
        </h2>

        <p className="mt-2 text-sm text-slate-500">{error}</p>

        <button
          onClick={loadDashboard}
          className="btn mt-5 bg-indigo-600 text-white"
        >
          <RefreshCw size={16} />
          {t('tryAgain')}
        </button>
      </div>
    );
  }

  if (!me || !list) {
    return (
      <div className="grid place-items-center py-24">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-indigo-200 border-t-indigo-600" />
        <p className="mt-3 text-sm text-slate-500">
          {t('loadingDashboard')}
        </p>
      </div>
    );
  }

  const isOfficer = me.role === 'officer';
  const now = Date.now();

  const open = list.filter((r) => r.status === 'under_review');
  const responded = list.filter((r) => r.status === 'responded');
  const rejected = list.filter((r) => r.status === 'rejected');

  const overdue = open.filter((r) => new Date(r.dueDate) < now);
  const urgent = open.filter((r) => r.urgent);
  const done = [...responded, ...rejected];

  const dept = isOfficer ? getDepartment(me.departmentId) : null;

  const filtered = list
    .filter((r) =>
      f === 'all' ||
      (f === 'pending' && r.status === 'under_review') ||
      (f === 'urgent' && r.urgent && r.status === 'under_review') ||
      (f === 'overdue' && r.status === 'under_review' && new Date(r.dueDate) < now) ||
      (f === 'done' && ['responded', 'rejected'].includes(r.status))
    )
    .filter((r) =>
      !q || `${r.id} ${r.subject}`.toLowerCase().includes(q.toLowerCase())
    );

  const sorted = [...filtered].sort((a, b) => {
    switch (sort) {
      case 'oldest':
        return new Date(a.createdAt) - new Date(b.createdAt);

      case 'deadline':
        return new Date(a.dueDate) - new Date(b.dueDate);

      case 'deadline-latest':
        return new Date(b.dueDate) - new Date(a.dueDate);

      case 'newest':
      default:
        return new Date(b.createdAt) - new Date(a.createdAt);
    }
  });

  // Dashboard analytics
  const total = Math.max(1, list.length);
  const p1 = (open.length / total) * 100;
  const p2 = p1 + (responded.length / total) * 100;

  const donut = `conic-gradient(#f59e0b 0 ${p1}%, #10b981 ${p1}% ${p2}%, #f43f5e ${p2}% 100%)`;

  const byDept = Object.entries(
    list.reduce((a, r) => ({
      ...a,
      [r.departmentId]: (a[r.departmentId] || 0) + 1
    }), {})
  )
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  const dueSoon = [...open]
    .sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate))
    .slice(0, 4);

  const filters = [
    ['all', t('all')],
    ['pending', t('pending')],
    ['urgent', t('urgent')],
    ['overdue', t('overdue')],
    ['done', t('closed')]
  ];

  return (
    <div className="animate-fade-up space-y-8">

      {/* Welcome section */}
      <div className="card relative overflow-hidden bg-gradient-to-r from-indigo-600 to-violet-700 p-7 text-white">
        <div className="animate-blob absolute -right-10 -top-10 h-48 w-48 rounded-full bg-orange-400/30 blur-3xl" />

        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold">
              {isOfficer
                ? `${dept?.emoji || ''} ${dept?.name || t('officerDashboard')}`
                : `${t('namaste')}, ${me.name?.split(' ')[0] || 'User'} 👋`}
            </h1>

            <p className="text-indigo-100">
              {isOfficer
                ? t('officerSubtitle')
                : t('citizenSubtitle')}
            </p>
          </div>

          {!isOfficer && (
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/appeals"
                className="btn border border-white/30 bg-white/10 text-white hover:bg-white/20"
              >
                <Scale size={16} />
                First Appeals
              </Link>
              <Link
                href="/submit"
                className="btn bg-white text-indigo-700 hover:bg-indigo-50"
              >
                <FilePlus2 size={16} />
                {t('newRTI')}
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* Unread Notifications Alert */}
      {unreadCount > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/80 p-4 text-sm text-indigo-950 shadow-sm">
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-indigo-600 text-white">
              <Bell size={18} />
            </span>
            <div>
              <p className="font-bold">You have {unreadCount} unread notification{unreadCount > 1 ? 's' : ''}</p>
              <p className="text-xs text-indigo-700">Updates regarding your applications or upcoming deadlines.</p>
            </div>
          </div>
          <Link
            href="/notifications"
            className="btn btn-ghost self-start sm:self-auto bg-white text-xs font-semibold text-indigo-700 hover:bg-indigo-100 shadow-sm shrink-0"
          >
            View Notifications
          </Link>
        </div>
      )}

      {/* Statistics */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          icon={Inbox}
          label={isOfficer ? t('totalReceived') : t('totalFiled')}
          value={list.length}
          color="bg-indigo-100 text-indigo-600"
        />

        <Stat
          icon={Clock}
          label={t('pending')}
          value={open.length}
          color="bg-amber-100 text-amber-600"
        />

        <Stat
          icon={isOfficer ? AlertTriangle : CheckCircle2}
          label={isOfficer
            ? `${t('overdue')} • ${urgent.length} ${t('urgent')}`
            : t('responded')}
          value={isOfficer ? overdue.length : responded.length}
          color={isOfficer
            ? 'bg-rose-100 text-rose-600'
            : 'bg-emerald-100 text-emerald-600'}
        />

        <Stat
          icon={CheckCircle2}
          label={t('closed')}
          value={done.length}
          color="bg-emerald-100 text-emerald-600"
        />
      </div>

      {/* Analytics */}
      {list.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-3">

          <div className="card flex items-center gap-6 p-6">
            <div
              className="grid h-28 w-28 shrink-0 place-items-center rounded-full"
              style={{ background: donut }}
            >
              <div className="grid h-20 w-20 place-items-center rounded-full bg-white text-center">
                <p className="text-xl font-extrabold leading-none">
                  {list.length}
                  <span className="block text-[10px] font-medium text-slate-500">
                    {t('total')}
                  </span>
                </p>
              </div>
            </div>

            <ul className="space-y-1.5 text-xs">
              <li className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
                {t('pending')} ({open.length})
              </li>

              <li className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                {t('responded')} ({responded.length})
              </li>

              <li className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
                {t('rejected')} ({rejected.length})
              </li>
            </ul>
          </div>

          <div className="card p-6 lg:col-span-2">
            <h3 className="mb-3 font-bold">
              {isOfficer ? t('dueSoon') : t('byDepartment')}
            </h3>

            {isOfficer ? (
              dueSoon.length ? (
                <ul className="space-y-2">
                  {dueSoon.map((r) => {
                    const l = daysLeft(r.dueDate);

                    return (
                      <li key={r.id}>
                        <Link
                          href={`/application/${r.id}`}
                          className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-2.5 text-sm transition hover:bg-indigo-50"
                        >
                          <span className="truncate font-medium">
                            {r.subject}
                          </span>

                          <b className={l < 0
                            ? 'text-rose-600'
                            : l <= 5
                              ? 'text-amber-600'
                              : 'text-slate-500'}>
                            {l < 0
                              ? `${-l} ${t('daysOverdue')}`
                              : `${l} ${t('daysLeft')}`}
                          </b>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-sm text-slate-500">
                  {t('noPendingApplications')}
                </p>
              )
            ) : (
              <div className="space-y-3">
                {byDept.map(([id, n]) => {
                  const d = getDepartment(id);

                  return (
                    <div key={id}>
                      <div className="mb-1 flex justify-between text-xs">
                        <span>
                          {d?.emoji} {d?.name || id}
                        </span>
                        <b>{n}</b>
                      </div>

                      <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="animate-grow h-full rounded-full bg-gradient-to-r from-orange-500 to-indigo-600"
                          style={{
                            width: `${(n / byDept[0][1]) * 100}%`
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Filters and Search */}
      <div className="space-y-4">

        <div className="flex flex-wrap items-center justify-between gap-3">

          {isOfficer ? (
            <div className="flex flex-wrap gap-2">
              {filters.map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => setF(k)}
                  className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${
                    f === k
                      ? 'bg-indigo-600 text-white shadow'
                      : 'bg-white text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : (
            <h2 className="text-lg font-bold">{t('myApplications')}</h2>
          )}

          <div className="relative w-full sm:w-72">
            <Search
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />

            <input
              className="input !pl-9"
              placeholder={t('searchPlaceholder')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </div>

        {/* Sorting */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-600">
            <ArrowUpDown size={16} />
            {t('sortApplications')}
          </div>

          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="input w-full sm:w-64"
          >
            <option value="newest">{t('newestFirst')}</option>
            <option value="oldest">{t('oldestFirst')}</option>
            <option value="deadline">{t('nearestDeadline')}</option>
            <option value="deadline-latest">{t('farthestDeadline')}</option>
          </select>
        </div>

      </div>

      {/* Application List */}
      <div className="space-y-3">

        {sorted.map((r) => {
          const d = getDepartment(r.departmentId);
          const left = daysLeft(r.dueDate);
          const isOpen = r.status === 'under_review';

          return (
            <Link
              key={r.id}
              href={`/application/${r.id}`}
              className="card card-hover group flex flex-wrap items-center justify-between gap-4 border-l-4 p-5"
              style={{
                borderLeftColor:
                  r.status === 'responded'
                    ? '#10b981'
                    : r.status === 'rejected'
                      ? '#f43f5e'
                      : '#f59e0b'
              }}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-indigo-600">
                    {r.id}
                  </span>

                  {r.urgent && (
                    <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-600">
                      {t('urgent').toUpperCase()}
                    </span>
                  )}

                  {isOfficer && r.ai?.confidence != null && (
                    <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-700">
                      {t('aiConfidence')} {r.ai.confidence}%
                    </span>
                  )}
                </div>

                <p className="mt-1 truncate font-semibold">
                  {r.subject}
                </p>

                <p className="text-xs text-slate-500">
                  {isOfficer
                    ? `${t('by')} ${r.applicantName}`
                    : `${d?.emoji || ''} ${d?.name || r.departmentId}`}
                  {' • '}{t('filed')} {fmtDate(r.createdAt)}
                </p>
              </div>

              <div className="flex items-center gap-4">
                {isOpen && (
                  <span className={`text-sm font-semibold ${
                    left < 0
                      ? 'text-rose-600'
                      : left <= 5
                        ? 'text-amber-600'
                        : 'text-slate-500'
                  }`}>
                    {left < 0
                      ? `${-left} ${t('daysOverdue')}`
                      : `${left} ${t('daysLeft')}`}
                  </span>
                )}

                <StatusBadge status={r.status} />

                <ArrowRight
                  size={16}
                  className="text-slate-400 transition group-hover:translate-x-1"
                />
              </div>
            </Link>
          );
        })}

        {!sorted.length && (
          <div className="card p-12 text-center text-slate-500">
            <p className="text-4xl">📭</p>

            <p className="mt-2 font-semibold">
              {q
                ? t('noApplicationsMatch')
                : t('noApplicationsCategory')}
            </p>

            {!isOfficer && !q && (
              <Link
                href="/submit"
                className="mt-3 inline-block font-semibold text-indigo-600"
              >
                {t('fileFirstRTI')} →
              </Link>
            )}
          </div>
        )}

      </div>

      <p className="text-right text-xs text-slate-400">
        {t('showing')} {sorted.length} {t('of')} {list.length} {t('applications')}
      </p>

    </div>
  );
}
