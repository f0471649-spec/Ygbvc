import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Mail, Send, ShieldAlert, Wrench } from 'lucide-react';
import { LegalLayout } from '../components/LegalLayout.tsx';
import { api } from '../lib/api.ts';
import { Link, useRouter } from '../lib/router.tsx';

type ContactTopic = 'general' | 'dmca' | 'advertising' | 'bug';

const TOPIC_OPTIONS: Array<{ value: ContactTopic; label: string }> = [
  { value: 'general', label: 'General Support / Question' },
  { value: 'dmca', label: 'DMCA / Copyright Takedown Notice' },
  { value: 'advertising', label: 'Advertising / Sponsorship Inquiry' },
  { value: 'bug', label: 'Broken Video / Bug Report' },
];

export function ContactPage() {
  const { search } = useRouter();
  const initialParam = new URLSearchParams(search).get('subject') || '';
  const initialTopic: ContactTopic =
    initialParam === 'dmca' || initialParam === 'advertising' || initialParam === 'bug'
      ? initialParam
      : 'general';

  const [topic, setTopic] = useState<ContactTopic>(initialTopic);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [referenceUrl, setReferenceUrl] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ id: string; created_at: string } | null>(null);

  useEffect(() => {
    const sub = new URLSearchParams(search).get('subject');
    if (sub === 'dmca' || sub === 'advertising' || sub === 'bug' || sub === 'general') {
      setTopic(sub);
    }
  }, [search]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setReceipt(null);

    if (name.trim().length < 2) {
      setError('Please enter your name (at least 2 characters).');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Please enter a valid email address.');
      return;
    }
    if (referenceUrl.trim() && !/^https:\/\//i.test(referenceUrl.trim())) {
      setError('Reference URL must start with https://');
      return;
    }
    if (message.trim().length < 10) {
      setError('Please write at least 10 characters in your message.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.submitContact({
        topic,
        name: name.trim(),
        email: email.trim(),
        reference_url: referenceUrl.trim(),
        message: message.trim(),
      });
      setReceipt({ id: res.id, created_at: res.created_at });
      setName('');
      setEmail('');
      setReferenceUrl('');
      setMessage('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send your message right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <LegalLayout
      title="Contact Us"
      subtitle="Reach the KinoVault team for support, DMCA takedown requests, broken links, or advertising inquiries."
    >
      <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-6">
        <div className="space-y-4">
          <div className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-5 space-y-3">
            <div className="flex items-center gap-2.5 text-[#F8FAFC] font-semibold text-sm">
              <Clock className="h-4 w-4 text-[#E50914]" />
              <span>Response Time</span>
            </div>
            <p className="text-xs leading-relaxed text-[#94A3B8]">
              We review general messages and verified DMCA takedown requests within{' '}
              <span className="text-[#CBD5E1] font-medium">24–48 hours</span>.
            </p>
          </div>

          <div className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-5 space-y-3">
            <div className="flex items-center gap-2.5 text-[#F8FAFC] font-semibold text-sm">
              <ShieldAlert className="h-4 w-4 text-[#E50914]" />
              <span>Copyright / DMCA</span>
            </div>
            <p className="text-xs leading-relaxed text-[#94A3B8]">
              Please include the exact KinoVault page URL and copyright ownership details. Read our{' '}
              <Link to="/dmca" className="text-[#E50914] hover:underline">
                DMCA checklist
              </Link>{' '}
              before submitting.
            </p>
          </div>

          <div className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-5 space-y-3">
            <div className="flex items-center gap-2.5 text-[#F8FAFC] font-semibold text-sm">
              <Wrench className="h-4 w-4 text-[#E50914]" />
              <span>Broken Links & Ads</span>
            </div>
            <p className="text-xs leading-relaxed text-[#94A3B8]">
              Select &ldquo;Broken Video / Bug Report&rdquo; to report dead streams, or
              &ldquo;Advertising&rdquo; for direct sponsor placements.
            </p>
          </div>
        </div>

        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-5 md:p-7 space-y-5"
        >
          <div className="flex items-center gap-2.5 border-b border-[#1F1F2E] pb-4">
            <Mail className="h-5 w-5 text-[#E50914]" />
            <h2 className="text-lg font-semibold text-[#F8FAFC]">Send a Message</h2>
          </div>

          {receipt && (
            <div
              role="status"
              className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 flex items-start gap-3 text-sm text-emerald-200"
            >
              <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-emerald-100">Message received successfully</p>
                <p className="text-xs text-emerald-200/90">
                  Reference ID: <span className="font-mono">{receipt.id}</span>. We will review
                  your request and reply to your email.
                </p>
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-[#E50914]/45 bg-[#E50914]/10 px-4 py-3 text-sm text-red-200"
            >
              {error}
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="contact-topic" className="block text-xs font-medium text-[#CBD5E1]">
              Topic
            </label>
            <select
              id="contact-topic"
              value={topic}
              onChange={(e) => setTopic(e.target.value as ContactTopic)}
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2.5 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            >
              {TOPIC_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="contact-name" className="block text-xs font-medium text-[#CBD5E1]">
                Your Name *
              </label>
              <input
                id="contact-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full name"
                className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder-[#94A3B8]/60 focus:border-[#E50914] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="contact-email" className="block text-xs font-medium text-[#CBD5E1]">
                Email Address *
              </label>
              <input
                id="contact-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder-[#94A3B8]/60 focus:border-[#E50914] focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="contact-url" className="block text-xs font-medium text-[#CBD5E1]">
              Page or Video URL {topic === 'dmca' || topic === 'bug' ? '(recommended)' : '(optional)'}
            </label>
            <input
              id="contact-url"
              type="url"
              value={referenceUrl}
              onChange={(e) => setReferenceUrl(e.target.value)}
              placeholder="https://yourdomain.com/watch/..."
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder-[#94A3B8]/60 focus:border-[#E50914] focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="contact-message" className="block text-xs font-medium text-[#CBD5E1]">
              Message *
            </label>
            <textarea
              id="contact-message"
              required
              rows={5}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={
                topic === 'dmca'
                  ? 'Describe the copyrighted work, include the exact page URL(s), good-faith statement, accuracy statement, and your electronic signature...'
                  : 'Write your message here...'
              }
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder-[#94A3B8]/60 focus:border-[#E50914] focus:outline-none resize-y"
            />
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <p className="text-[11px] text-[#94A3B8]">
              By submitting, you agree to our{' '}
              <Link to="/privacy" className="text-[#CBD5E1] hover:text-white underline">
                Privacy Policy
              </Link>
              .
            </p>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#E50914] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#F40612] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Send className="h-4 w-4" />
              <span>{submitting ? 'Sending...' : 'Send Message'}</span>
            </button>
          </div>
        </form>
      </div>
    </LegalLayout>
  );
}
