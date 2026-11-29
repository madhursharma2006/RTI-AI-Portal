'use client';

import { useEffect, useState } from 'react';
import {
  User,
  Mail,
  Phone,
  MapPin,
  Globe,
  Shield,
  Save,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Lock
} from 'lucide-react';
import { fetchJson } from '@/lib/client-fetch';
import { buildLoginRedirectUrl } from '@/lib/redirect';
import { useLanguage } from '@/components/LanguageProvider';

export default function ProfilePage() {
  const { language, languages, changeLanguage, t } = useLanguage();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [user, setUser] = useState(null);

  // Form states
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [prefLang, setPrefLang] = useState('en');

  async function loadProfile() {
    setLoading(true);
    setError('');
    try {
      const res = await fetchJson('/api/profile');
      if (res.status === 401) {
        window.location.replace(buildLoginRedirectUrl('/profile'));
        return;
      }
      if (!res.ok) {
        setError(res.error || 'Failed to load user profile.');
        return;
      }
      const u = res.data?.user;
      setUser(u);
      setName(u.name || '');
      setPhone(u.phone || '');
      setAddress(u.address || '');
      setPrefLang(u.languagePreference || 'en');
    } catch {
      setError('An unexpected error occurred while loading profile.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadProfile();
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');

    try {
      const payload = {
        name: name.trim(),
        phone: phone.trim() ? phone.trim() : null,
        address: address.trim() ? address.trim() : null,
        languagePreference: prefLang,
      };

      const res = await fetchJson('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        setError(res.error || 'Failed to update profile.');
        return;
      }

      setUser(res.data?.user);
      setSuccess('Profile updated successfully.');

      // Update active language provider without triggering a duplicate PATCH
      if (prefLang !== language) {
        changeLanguage(prefLang, { skipRemoteSync: true });
      }
    } catch {
      setError('Failed to update profile. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16">
        <div className="grid place-items-center py-20">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-indigo-200 border-t-indigo-600" />
          <p className="mt-3 text-sm text-slate-500">Loading profile details...</p>
        </div>
      </div>
    );
  }

  if (error && !user) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <div className="card p-8">
          <AlertTriangle size={36} className="mx-auto text-rose-500" />
          <h2 className="mt-4 text-xl font-bold text-slate-800">Unable to load profile</h2>
          <p className="mt-2 text-sm text-slate-500">{error}</p>
          <button onClick={loadProfile} className="btn mt-6 bg-indigo-600 text-white">
            <RefreshCw size={16} />
            Try again
          </button>
        </div>
      </div>
    );
  }

  const firstLetter = (user?.name || 'U').charAt(0).toUpperCase();

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      {/* Header Profile Card */}
      <div className="card mb-8 p-6 sm:p-8 bg-gradient-to-r from-slate-900 to-indigo-950 text-white shadow-xl">
        <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5">
          <span className="grid h-20 w-20 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-orange-400 to-indigo-500 text-3xl font-black text-white shadow-lg">
            {firstLetter}
          </span>

          <div className="text-center sm:text-left flex-1">
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
              <h1 className="text-2xl font-black tracking-tight">{user?.name}</h1>
              <span className="rounded-full bg-white/20 px-3 py-0.5 text-xs font-semibold uppercase tracking-wider text-white">
                {user?.role}
              </span>
            </div>

            <p className="mt-1 text-sm text-slate-300 flex items-center justify-center sm:justify-start gap-2">
              <Mail size={14} className="text-slate-400" />
              <span>{user?.email}</span>
            </p>

            {user?.departmentId && (
              <p className="mt-2 text-xs text-indigo-200">
                Department: <span className="font-semibold text-white">{user.departmentId}</span>
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Edit Form */}
      <div className="card p-6 sm:p-8">
        <div className="mb-6 border-b border-slate-100 pb-4">
          <h2 className="text-lg font-bold text-slate-900">Personal Details & Preferences</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage your personal profile and preferred display language.
          </p>
        </div>

        {success && (
          <div className="mb-6 flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
            <CheckCircle2 size={18} className="shrink-0 text-emerald-600" />
            <span>{success}</span>
          </div>
        )}

        {error && (
          <div className="mb-6 flex items-center gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <AlertTriangle size={18} className="shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Full Name */}
          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600">
              Full Name <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <User size={16} className="absolute left-3.5 top-3.5 text-slate-400" />
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Enter your full name"
                className="input pl-10"
              />
            </div>
          </div>

          {/* Email Address (Read-only) */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                Email Address
              </label>
              <span className="flex items-center gap-1 text-[11px] text-slate-400">
                <Lock size={12} /> Read-only
              </span>
            </div>
            <div className="relative">
              <Mail size={16} className="absolute left-3.5 top-3.5 text-slate-400" />
              <input
                type="email"
                disabled
                value={user?.email || ''}
                className="input pl-10 bg-slate-50 text-slate-500 cursor-not-allowed border-dashed"
              />
            </div>
            <p className="mt-1 text-[11px] text-slate-400">
              Your email is used for statutory authentication and official notifications.
            </p>
          </div>

          {/* Phone Number */}
          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600">
              Phone Number
            </label>
            <div className="relative">
              <Phone size={16} className="absolute left-3.5 top-3.5 text-slate-400" />
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="input pl-10"
              />
            </div>
          </div>

          {/* Postal Address */}
          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600">
              Residential / Communication Address
            </label>
            <div className="relative">
              <MapPin size={16} className="absolute left-3.5 top-3.5 text-slate-400" />
              <textarea
                rows={3}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Enter your full postal address..."
                className="input pl-10 pt-2.5 resize-none"
              />
            </div>
          </div>

          {/* Preferred Language */}
          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600">
              Preferred Portal Language
            </label>
            <div className="relative">
              <Globe size={16} className="absolute left-3.5 top-3.5 text-slate-400" />
              <select
                value={prefLang}
                onChange={(e) => setPrefLang(e.target.value)}
                className="input pl-10"
              >
                {languages.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.native} ({l.name})
                  </option>
                ))}
              </select>
            </div>
            <p className="mt-1 text-[11px] text-slate-400">
              Selected language preference is automatically synchronized with your account across sessions.
            </p>
          </div>

          {/* Action Buttons */}
          <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
            <button
              type="submit"
              disabled={saving}
              className="btn bg-indigo-600 text-white hover:bg-indigo-700"
            >
              <Save size={16} />
              <span>{saving ? 'Saving changes...' : 'Save Changes'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
