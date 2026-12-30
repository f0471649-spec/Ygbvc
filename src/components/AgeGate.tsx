import { useState } from 'react';
import { ShieldAlert, ExternalLink } from 'lucide-react';
import { Link } from '../lib/router.tsx';

export const AGE_GATE_STORAGE_KEY = 'kv_age_verified_18';

export function readAgeVerified(): boolean {
  try {
    return window.localStorage.getItem(AGE_GATE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function persistAgeVerified(): void {
  try {
    window.localStorage.setItem(AGE_GATE_STORAGE_KEY, '1');
  } catch {
    // Ignore storage quota/privacy-mode errors; React state still unlocks current session.
  }
}

export function AgeGate({ onConfirm }: { onConfirm: () => void }) {
  const [denied, setDenied] = useState(false);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="age-gate-title"
      data-testid="age-gate"
      className="relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-[#09090D] px-4 py-10 text-[#F8FAFC]"
    >
      {/* Subtle ambient crimson glow behind the card */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(229,9,20,0.12)_0%,rgba(9,9,13,0)_60%)]"
      />

      <div className="relative z-10 w-full max-w-md rounded-2xl border border-[#1F1F2E] bg-[#12121A] p-7 shadow-2xl sm:p-8">
        {/* Brand mark */}
        <div className="mb-6 flex items-center justify-center gap-2.5">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded bg-[#E50914] text-sm font-bold text-white">
            K
          </span>
          <span className="font-display text-xl font-bold tracking-tight text-[#F8FAFC]">
            KinoVault
          </span>
        </div>

        {!denied ? (
          <div className="text-center">
            <div className="mx-auto mb-5 inline-flex h-16 w-16 items-center justify-center rounded-2xl border border-[#E50914]/40 bg-[#E50914]/10 font-display text-2xl font-extrabold tracking-tight text-[#F8FAFC]">
              18<span className="text-[#E50914]">+</span>
            </div>

            <h1
              id="age-gate-title"
              className="font-display text-2xl font-bold tracking-tight text-[#F8FAFC]"
            >
              Age Verification Required
            </h1>

            <p className="mt-3 text-sm leading-relaxed text-[#94A3B8]">
              This website contains age-restricted adult content intended strictly for viewers{' '}
              <span className="font-semibold text-[#F8FAFC]">18 years of age or older</span>. By
              clicking Yes, you confirm that you are legally an adult in your jurisdiction.
            </p>

            <div className="mt-7 flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                data-testid="age-gate-yes"
                onClick={onConfirm}
                className="flex min-h-[48px] flex-1 cursor-pointer items-center justify-center rounded-xl bg-[#E50914] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#F40612] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] focus-visible:ring-offset-2 focus-visible:ring-offset-[#12121A]"
              >
                Yes, I am 18+
              </button>
              <button
                type="button"
                data-testid="age-gate-no"
                onClick={() => setDenied(true)}
                className="flex min-h-[48px] flex-1 cursor-pointer items-center justify-center rounded-xl border border-[#1F1F2E] bg-[#171722] px-5 py-3 text-sm font-semibold text-[#F8FAFC] transition-colors hover:border-[#3A3A52] hover:bg-[#1E1E2D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] focus-visible:ring-offset-2 focus-visible:ring-offset-[#12121A]"
              >
                No, Exit
              </button>
            </div>

            <p className="mt-6 text-xs leading-relaxed text-[#94A3B8]/80">
              By entering, you agree to our{' '}
              <Link to="/terms" className="text-[#F8FAFC]/90 underline hover:text-[#E50914]">
                Terms of Service
              </Link>{' '}
              and{' '}
              <Link to="/privacy" className="text-[#F8FAFC]/90 underline hover:text-[#E50914]">
                Privacy Policy
              </Link>
              .
            </p>
          </div>
        ) : (
          <div data-testid="age-gate-denied" className="text-center">
            <div className="mx-auto mb-5 inline-flex h-16 w-16 items-center justify-center rounded-2xl border border-[#1F1F2E] bg-[#171722] text-[#E50914]">
              <ShieldAlert className="h-8 w-8" />
            </div>

            <h1
              id="age-gate-title"
              className="font-display text-2xl font-bold tracking-tight text-[#F8FAFC]"
            >
              Access Restricted
            </h1>

            <p className="mt-3 text-sm leading-relaxed text-[#94A3B8]">
              Sorry, you must be <span className="font-semibold text-[#F8FAFC]">18 or older</span> to
              access this website. Please leave this page now.
            </p>

            <div className="mt-7 flex flex-col gap-3">
              <a
                href="https://www.google.com"
                rel="noopener noreferrer"
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#E50914] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#F40612] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] focus-visible:ring-offset-2 focus-visible:ring-offset-[#12121A]"
              >
                Leave Site
                <ExternalLink className="h-4 w-4" />
              </a>
              <button
                type="button"
                data-testid="age-gate-back"
                onClick={() => setDenied(false)}
                className="cursor-pointer py-2 text-xs font-medium text-[#94A3B8] transition-colors hover:text-[#F8FAFC]"
              >
                I clicked No by mistake — Go back
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
