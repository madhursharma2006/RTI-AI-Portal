
'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useLanguage } from '@/components/LanguageProvider';
import { fetchJson } from '@/lib/client-fetch';
import {
  Scale,
  LogOut,
  Menu,
  X,
  Globe,
  Bell,
  User as UserIcon
} from 'lucide-react';

export default function Navbar() {
  const path = usePathname();

  const { language, languages, changeLanguage, t } = useLanguage();

  const [user, setUser] = useState(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [pct, setPct] = useState(0);
  const [authLoading, setAuthLoading] = useState(true);
  const [logoutLoading, setLogoutLoading] = useState(false);

  const links = [
    { href: '/', label: t('home') },
    ...(user?.role === 'officer' ? [] : [{ href: '/submit', label: t('submit') }]),
    { href: '/track', label: t('track') },
    { href: '/archive', label: t('archive') },
    { href: '/dashboard', label: t('dashboard') },
    ...(user?.role === 'citizen' ? [{ href: '/appeals', label: 'Appeals' }] : []),
  ];

  useEffect(() => {
    let active = true;

    async function getUser() {
      try {
        const [out, countOut] = await Promise.all([
          fetchJson('/api/auth/me'),
          fetchJson('/api/notifications/unread-count'),
        ]);
        if (active) {
          setUser(out.ok ? out.data?.user || null : null);
          setUnreadCount(countOut.ok ? countOut.data?.unreadCount || 0 : 0);
        }
      } catch {
        if (active) {
          setUser(null);
          setUnreadCount(0);
        }
      } finally {
        if (active) setAuthLoading(false);
      }
    }

    getUser();
    setOpen(false);

    return () => {
      active = false;
    };
  }, [path]);

  useEffect(() => {
    const handleScroll = () => {
      const h = document.documentElement;

      setScrolled(h.scrollTop > 10);

      setPct(
        Math.min(
          100,
          (h.scrollTop / Math.max(1, h.scrollHeight - h.clientHeight)) * 100
        )
      );
    };

    handleScroll();

    window.addEventListener('scroll', handleScroll, {
      passive: true
    });

    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const logout = async () => {
    try {
      setLogoutLoading(true);

      const response = await fetch('/api/auth/logout', {
        method: 'POST'
      });

      if (!response.ok) throw new Error('Logout failed');

      try {
        localStorage.removeItem('rti-language-user');
      } catch {}

      window.location.href = '/';
    } catch (error) {
      console.error('Logout error:', error);
      setLogoutLoading(false);
      alert('Unable to log out. Please try again.');
    }
  };

  const isActive = (href) => path === href;

  const firstLetter =
    user?.name?.trim()?.charAt(0)?.toUpperCase() || 'U';

  const LanguageSelector = () => (
    <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2 py-2">
      <Globe size={16} className="shrink-0 text-indigo-600" />

      <select
        value={language}
        onChange={(e) => changeLanguage(e.target.value)}
        aria-label="Select language"
        className="max-w-[125px] bg-transparent text-sm font-medium text-slate-700 outline-none"
      >
        {languages.map((item) => (
          <option key={item.code} value={item.code}>
            {item.name}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <header className="no-print sticky top-0 z-50">

      <div className="h-1 bg-gradient-to-r from-orange-500 via-white to-green-600" />

      <div
        className={`border-b transition duration-300 ${
          scrolled
            ? 'border-slate-200 bg-white/90 shadow-lg shadow-indigo-900/5 backdrop-blur-xl'
            : 'border-transparent bg-white/40 backdrop-blur'
        }`}
      >

        <nav
          className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3"
          aria-label="Main navigation"
        >

          {/* Logo */}
          <Link
            href="/"
            className="flex items-center gap-2 text-lg font-extrabold text-slate-900"
            aria-label="RTI AI Home"
          >
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-lg shadow-indigo-500/30">
              <Scale size={18} />
            </span>

            RTI
            <span className="bg-gradient-to-r from-orange-500 to-green-600 bg-clip-text text-transparent">
              ·AI
            </span>
          </Link>

          {/* Desktop navigation */}
          <div className="hidden items-center gap-1 md:flex">
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={isActive(link.href) ? 'page' : undefined}
                className={`relative rounded-lg px-3 py-2 text-sm font-medium transition ${
                  isActive(link.href)
                    ? 'text-indigo-700'
                    : 'text-slate-600 hover:text-indigo-600'
                }`}
              >
                {link.label}

                <span
                  className={`absolute inset-x-3 -bottom-0.5 h-0.5 rounded bg-gradient-to-r from-orange-500 to-indigo-600 transition-transform duration-300 ${
                    isActive(link.href) ? 'scale-x-100' : 'scale-x-0'
                  }`}
                />
              </Link>
            ))}
          </div>

          {/* Desktop user section */}
          <div className="hidden items-center gap-3 md:flex">

            <LanguageSelector />

            {!authLoading && (
              user ? (
                <>
                  <Link
                    href="/notifications"
                    className="relative grid h-9 w-9 place-items-center rounded-lg text-slate-600 transition hover:bg-slate-100"
                    title={t('notifications') || 'Notifications'}
                    aria-label={t('notifications') || 'Notifications'}
                  >
                    <Bell size={18} />
                    {unreadCount > 0 && (
                      <span className="absolute -top-1 -right-1 grid h-5 min-w-[20px] place-items-center rounded-full bg-rose-600 px-1 text-[11px] font-bold text-white shadow-sm">
                        {unreadCount > 9 ? '9+' : unreadCount}
                      </span>
                    )}
                  </Link>

                  <Link
                    href="/profile"
                    className="flex items-center gap-2 rounded-lg p-1 transition hover:bg-slate-100"
                    title={t('profile') || 'Profile'}
                  >
                    <span className="grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-orange-400 to-indigo-600 text-sm font-bold text-white">
                      {firstLetter}
                    </span>

                    <div className="leading-tight text-left">
                      <p className="max-w-[140px] truncate text-sm font-semibold text-slate-800">
                        {user.name || 'User'}
                      </p>

                      <p className="text-xs capitalize text-slate-500">
                        {user.role || 'Citizen'}
                      </p>
                    </div>
                  </Link>

                  <button
                    onClick={logout}
                    disabled={logoutLoading}
                    className="btn-ghost !px-3"
                    title={t('logout')}
                    aria-label={t('logout')}
                  >
                    <LogOut size={16} />
                  </button>
                </>
              ) : (
                <>
                  <Link href="/login" className="btn-ghost">
                    {t('login')}
                  </Link>

                  <Link href="/register" className="btn-primary">
                    {t('register')}
                  </Link>
                </>
              )
            )}

          </div>

          {/* Mobile menu button */}
          <button
            className="rounded-lg p-2 transition hover:bg-slate-100 md:hidden"
            onClick={() => setOpen(!open)}
            aria-label={open ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={open}
          >
            {open ? <X size={22} /> : <Menu size={22} />}
          </button>

        </nav>

        {/* Mobile navigation */}
        {open && (
          <div className="space-y-2 border-t bg-white px-4 pb-4 pt-3 md:hidden">

            <div className="px-3 py-2">
              <LanguageSelector />
            </div>

            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setOpen(false)}
                aria-current={isActive(link.href) ? 'page' : undefined}
                className={`block rounded-lg px-3 py-2 text-sm font-medium transition ${
                  isActive(link.href)
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {link.label}
              </Link>
            ))}

            {!authLoading && (
              user ? (
                <div className="border-t pt-3">
                  <div className="mb-3 flex items-center gap-3 px-3">
                    <span className="grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-orange-400 to-indigo-600 text-sm font-bold text-white">
                      {firstLetter}
                    </span>

                    <div>
                      <p className="text-sm font-semibold">
                        {user.name || 'User'}
                      </p>

                      <p className="text-xs capitalize text-slate-500">
                        {user.role || 'Citizen'}
                      </p>
                    </div>
                  </div>

                  <Link
                    href="/notifications"
                    onClick={() => setOpen(false)}
                    className="flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100"
                  >
                    <span className="flex items-center gap-2">
                      <Bell size={16} />
                      {t('notifications') || 'Notifications'}
                    </span>
                    {unreadCount > 0 && (
                      <span className="rounded-full bg-rose-600 px-2 py-0.5 text-xs font-bold text-white">
                        {unreadCount}
                      </span>
                    )}
                  </Link>

                  <Link
                    href="/profile"
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100"
                  >
                    <UserIcon size={16} />
                    {t('profile') || 'Profile'}
                  </Link>

                  <button
                    onClick={logout}
                    disabled={logoutLoading}
                    className="btn-ghost mt-2 w-full justify-start gap-2"
                  >
                    <LogOut size={16} />
                    {logoutLoading ? 'Logging out...' : t('logout')}
                  </button>
                </div>
              ) : (
                <div className="flex gap-2 border-t pt-3">
                  <Link
                    href="/login"
                    onClick={() => setOpen(false)}
                    className="btn-ghost flex-1 text-center"
                  >
                    {t('login')}
                  </Link>

                  <Link
                    href="/register"
                    onClick={() => setOpen(false)}
                    className="btn-primary flex-1 text-center"
                  >
                    {t('register')}
                  </Link>
                </div>
              )
            )}

          </div>
        )}

        {/* Scroll progress indicator */}
        <div
          className="h-0.5 bg-gradient-to-r from-orange-500 via-indigo-600 to-green-600 transition-[width] duration-150"
          style={{ width: `${pct}%` }}
          role="progressbar"
          aria-label="Page scroll progress"
          aria-valuenow={Math.round(pct)}
          aria-valuemin={0}
          aria-valuemax={100}
        />

      </div>
    </header>
  );
}
