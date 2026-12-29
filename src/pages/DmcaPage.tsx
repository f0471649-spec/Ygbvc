import { ArrowRight, ShieldAlert } from 'lucide-react';
import { LegalLayout, LegalSection } from '../components/LegalLayout.tsx';
import { Link } from '../lib/router.tsx';

export function DmcaPage() {
  return (
    <LegalLayout
      title="DMCA & Copyright Policy"
      subtitle="Procedure for submitting copyright takedown requests for external links indexed on KinoVault."
      lastUpdated="December 26, 2026"
    >
      <div className="rounded-xl border border-[#E50914]/35 bg-[#E50914]/10 p-5 md:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <ShieldAlert className="h-5 w-5 text-[#E50914] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-[#F8FAFC]">
              Need a link removed?
            </p>
            <p className="text-xs md:text-sm text-[#CBD5E1]">
              Submit a takedown notice directly through our contact form. Valid notices are typically
              reviewed within 24–48 hours.
            </p>
          </div>
        </div>
        <Link
          to="/contact?subject=dmca"
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#E50914] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#F40612] transition-colors shrink-0 whitespace-nowrap"
        >
          <span>Submit DMCA Notice</span>
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>

      <LegalSection heading="1. Zero-Host Statement">
        <p>
          KinoVault respects the intellectual property rights of creators and publishers. Please note
          that KinoVault <strong>does not host, upload, or store video files</strong> on its own
          servers. Every entry in our catalog consists strictly of descriptive metadata and an
          external HTTPS link or official embed pointing to a third-party platform.
        </p>
        <p>
          Removing a link from KinoVault removes it from our catalog index, but to remove the source
          media file permanently from the internet, you should also contact the original hosting
          platform directly.
        </p>
      </LegalSection>

      <LegalSection heading="2. What to Include in a Valid DMCA Takedown Notice">
        <p>
          To help us process your request quickly under the Digital Millennium Copyright Act (DMCA)
          or equivalent local law, please include all of the following:
        </p>
        <ul className="list-disc pl-5 space-y-1.5 text-[#CBD5E1]">
          <li>Your full legal name, company/organization (if any), and valid email address.</li>
          <li>Identification of the copyrighted work you claim has been infringed.</li>
          <li>
            The exact KinoVault page URL(s) (for example, <code>https://yourdomain.com/watch/...</code>) where
            the link appears.
          </li>
          <li>
            A statement that you have a good-faith belief that the disputed use is not authorized by
            the copyright owner, its agent, or the law.
          </li>
          <li>
            A statement, under penalty of perjury, that the information in your notice is accurate
            and that you are the copyright owner or authorized to act on the owner’s behalf.
          </li>
          <li>Your physical or electronic signature (typing your full legal name).</li>
        </ul>
      </LegalSection>

      <LegalSection heading="3. Removal Timeline">
        <p>
          Once we receive a complete and valid takedown notice via our{' '}
          <Link to="/contact?subject=dmca" className="text-[#E50914] hover:underline">
            Contact page
          </Link>
          , we review the request and remove or disable access to the infringing link/metadata
          within <strong>24 to 48 hours</strong>.
        </p>
      </LegalSection>

      <LegalSection heading="4. Counter-Notification">
        <p>
          If you believe a link was removed by mistake or misidentification, you may submit a
          counter-notification through the Contact form including your name, email address, the URL
          that was removed, a good-faith statement explaining the error, and your electronic
          signature.
        </p>
      </LegalSection>

      <LegalSection heading="5. Repeat Infringers">
        <p>
          KinoVault reserves the right to permanently block external source URLs or domains that are
          repeatedly associated with verified copyright infringement notices.
        </p>
      </LegalSection>
    </LegalLayout>
  );
}
