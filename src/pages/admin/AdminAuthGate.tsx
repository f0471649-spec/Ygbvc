import React, { useState } from 'react';
import { Lock } from 'lucide-react';
import { api, setAdminToken } from '../../lib/api.ts';

export function AdminAuthGate({
  setupRequired,
  onAuthenticated,
}: {
  setupRequired: boolean;
  onAuthenticated: (admin: { id: string; email: string; role: string }) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (setupRequired && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      const res = setupRequired
        ? await api.setupAdmin(email.trim(), password)
        : await api.loginAdmin(email.trim(), password);
      setAdminToken(res.token);
      onAuthenticated(res.admin);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-16 md:py-24">
      <div className="rounded-2xl border border-[#1F1F2E] bg-[#12121A] p-7 md:p-8 space-y-6 shadow-2xl">
        <div className="space-y-2 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#E50914]/15 text-[#E50914]">
            <Lock className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold text-[#F8FAFC]">
            {setupRequired ? 'Claim Admin Account' : 'Admin Sign In'}
          </h1>
          <p className="text-xs text-[#94A3B8] leading-relaxed">
            {setupRequired
              ? 'First-run setup: create your admin email and password (min 8 characters). This setup route locks immediately after claiming.'
              : 'Sign in with your administrator credentials to manage videos, categories, models, and monetization settings.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="admin-email" className="block text-xs font-medium text-[#CBD5E1]">
              Email
            </label>
            <input
              id="admin-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@yourdomain.com"
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder-[#94A3B8]/50 focus:border-[#E50914] focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="admin-password" className="block text-xs font-medium text-[#CBD5E1]">
              Password
            </label>
            <input
              id="admin-password"
              type="password"
              required
              minLength={setupRequired ? 8 : 1}
              autoComplete={setupRequired ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={setupRequired ? 'At least 8 characters' : 'Enter password'}
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder-[#94A3B8]/50 focus:border-[#E50914] focus:outline-none"
            />
          </div>

          {setupRequired && (
            <div className="space-y-1.5">
              <label htmlFor="admin-password-confirm" className="block text-xs font-medium text-[#CBD5E1]">
                Confirm Password
              </label>
              <input
                id="admin-password-confirm"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repeat password"
                className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder-[#94A3B8]/50 focus:border-[#E50914] focus:outline-none"
              />
            </div>
          )}

          {error && (
            <div role="alert" className="rounded-lg border border-[#E50914]/40 bg-[#E50914]/10 px-3 py-2 text-xs text-[#FCA5A5]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-[#E50914] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#F40612] transition-colors disabled:opacity-50 cursor-pointer"
          >
            {busy
              ? 'Please wait...'
              : setupRequired
                ? 'Create Admin Account'
                : 'Sign In'}
          </button>
        </form>
      </div>
    </div>
  );
}
