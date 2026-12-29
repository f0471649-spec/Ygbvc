import { LegalLayout, LegalSection } from '../components/LegalLayout.tsx';
import { Link } from '../lib/router.tsx';

export function TermsPage() {
  return (
    <LegalLayout
      title="Terms of Service"
      subtitle="Rules and conditions for accessing and using the KinoVault streaming catalog."
      lastUpdated="December 26, 2026"
    >
      <LegalSection heading="1. Acceptance of Terms">
        <p>
          By accessing or using KinoVault, you agree to be bound by these Terms of Service and our{' '}
          <Link to="/privacy" className="text-[#E50914] hover:underline">
            Privacy Policy
          </Link>
          . If you do not agree with these terms, please stop using the website.
        </p>
      </LegalSection>

      <LegalSection heading="2. Nature of the Service (Zero-Host Index)">
        <p>
          KinoVault operates strictly as a metadata catalog and external link player. No video files
          are uploaded to, stored on, or permanently hosted by our servers. Playback is delivered
          through external direct stream URLs or official embed players provided by third-party
          websites.
        </p>
      </LegalSection>

      <LegalSection heading="3. Acceptable Use">
        <p>When using KinoVault, you agree not to:</p>
        <ul className="list-disc pl-5 space-y-1.5 text-[#CBD5E1]">
          <li>Use automated bots, scrapers, or excessive requests that overload the server.</li>
          <li>Attempt to bypass authentication, rate limits, stream tokens, or security controls.</li>
          <li>Submit false, abusive, or malicious content through the Contact or DMCA forms.</li>
          <li>Use the website in any way that violates applicable local or international law.</li>
        </ul>
      </LegalSection>

      <LegalSection heading="4. Third-Party Links & Content">
        <p>
          KinoVault does not own, control, or endorse the content hosted on external websites.
          External availability, video quality, captions, and host policies are solely controlled
          by their respective origin platforms. We reserve the right to remove or update any link
          from our catalog at any time without prior notice.
        </p>
      </LegalSection>

      <LegalSection heading="5. Intellectual Property & Copyright">
        <p>
          The KinoVault interface, branding, and software belong to the site operator. All video
          titles, thumbnails, trademarks, and media remain the property of their respective owners.
          If you believe a link infringes your copyright, please review our{' '}
          <Link to="/dmca" className="text-[#E50914] hover:underline">
            DMCA Takedown Policy
          </Link>
          .
        </p>
      </LegalSection>

      <LegalSection heading="6. Advertising & Sponsorships">
        <p>
          To keep the platform free, KinoVault displays clearly labeled advertisements and sponsor
          placements. Interactions with third-party advertisers occur strictly between you and the
          advertiser; KinoVault is not responsible for third-party offers or external landing pages.
        </p>
      </LegalSection>

      <LegalSection heading="7. Disclaimer & Limitation of Liability">
        <p>
          KinoVault is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo; without
          warranties of any kind. We are not liable for any indirect, incidental, or consequential
          damages arising from your use of the website, external streams, or third-party links.
        </p>
      </LegalSection>

      <LegalSection heading="8. Changes & Contact">
        <p>
          We may update these Terms of Service as needed. Continued use of the site after updates
          means you accept the revised terms. For questions, visit our{' '}
          <Link to="/contact" className="text-[#E50914] hover:underline">
            Contact page
          </Link>
          .
        </p>
      </LegalSection>
    </LegalLayout>
  );
}
