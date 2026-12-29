import type { ReactNode } from 'react';
import { FileText, Mail, Shield, ShieldAlert } from 'lucide-react';
import { Link, useRouter } from '../lib/router.tsx';

const LEGAL_TABS = [
  { label: 'Privacy Policy', to: '/privacy', icon: Shield },
  { label: 'Terms of Service', to: '/terms', icon: FileText },
  { label: 'DMCA', to: '/dmca', icon: ShieldAlert },
  { label: 'Contact', to: '/contact', icon: Mail },
] as const;

export function LegalLayout({
  title,
  subtitle,
  lastUpdated,
  children,
}: {
  title: string;
  subtitle: string;
  lastUpdated?: string;
  children: ReactNode;
}) {
  const { pathname } = useRouter();

  return (
    <div className="mx-auto max-w-[1040px] px-4 md:px-8 py-8 md:py-12 space-y-8">
      <nav aria-label="Legal and support navigation" className="flex flex-wrap gap-2">
        {LEGAL_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = pathname === tab.to;
          return (
            <Link
              key={tab.to}
              to={tab.to}
              className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs md:text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'border-[#E50914] bg-[#E50914]/15 text-[#F8FAFC]'
                  : 'border-[#1F1F2E] bg-[#12121A] text-[#94A3B8] hover:border-[#94A3B8]/40 hover:text-[#F8FAFC]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </nav>

      <header className="space-y-3 border-b border-[#1F1F2E] pb-6">
        <h1 className="text-2xl md:text-4xl font-bold tracking-tight text-[#F8FAFC]">
          {title}
        </h1>
        <p className="text-sm md:text-base text-[#94A3B8] max-w-2xl leading-relaxed">
          {subtitle}
        </p>
        {lastUpdated && (
          <p className="text-xs font-medium text-[#94A3B8]/80">
            Last updated: <span className="text-[#CBD5E1]">{lastUpdated}</span>
          </p>
        )}
      </header>

      <div className="space-y-6">{children}</div>
    </div>
  );
}

export function LegalSection({
  heading,
  children,
}: {
  heading: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-5 md:p-7 space-y-3">
      <h2 className="text-base md:text-lg font-semibold text-[#F8FAFC]">
        {heading}
      </h2>
      <div className="space-y-3 text-sm leading-relaxed text-[#CBD5E1]">
        {children}
      </div>
    </section>
  );
}
