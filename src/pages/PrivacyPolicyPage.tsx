import { LegalLayout, LegalSection } from '../components/LegalLayout.tsx';
import { Link } from '../lib/router.tsx';

export function PrivacyPolicyPage() {
  return (
    <LegalLayout
      title="Privacy Policy"
      subtitle="How KinoVault handles browser data, third-party embeds, advertising, and contact submissions."
      lastUpdated="December 26, 2026"
    >
      <LegalSection heading="1. Overview & No-Account Browsing">
        <p>
          KinoVault is a standalone streaming catalog that stores only video metadata and external
          links. You can browse and watch videos without creating an account, and we do not require
          your name, phone number, or payment details to use the site.
        </p>
      </LegalSection>

      <LegalSection heading="2. Information Stored Locally in Your Browser">
        <p>
          To keep playback smooth and personalized without user accounts, KinoVault uses standard
          browser storage (<code>localStorage</code> and <code>sessionStorage</code>) directly on your device:
        </p>
        <ul className="list-disc pl-5 space-y-1.5 text-[#CBD5E1]">
          <li>Like state so the site remembers videos and Shorts you liked.</li>
          <li>View deduplication per session so quick page refreshes do not double-count views.</li>
          <li>Shorts feed preference signals to improve recommendations inside your browser.</li>
          <li>Ad frequency caps (for example, limiting click popunders to once per session or video).</li>
        </ul>
        <p>You can clear this data at any time from your browser settings.</p>
      </LegalSection>

      <LegalSection heading="3. Server Logs & Contact Form Data">
        <p>
          When you visit KinoVault, our server processes standard technical request information
          (such as IP address for basic rate limiting and security protection) and aggregate view/like
          counters for videos.
        </p>
        <p>
          If you submit a message through our{' '}
          <Link to="/contact" className="text-[#E50914] hover:underline">
            Contact page
          </Link>
          , we store your name, email address, topic, optional reference URL, and message solely to
          review and respond to your inquiry or DMCA notice.
        </p>
      </LegalSection>

      <LegalSection heading="4. Third-Party Advertising & Cookies">
        <p>
          KinoVault may display third-party advertisements (such as Adsterra native cards, banners,
          or direct links) isolated inside sandboxed frames. Third-party ad networks may use cookies,
          local storage, or device identifiers in accordance with their own privacy policies to
          deliver relevant ads and prevent fraud.
        </p>
        <p>
          You can control or disable third-party cookies using your browser privacy controls or
          device advertising settings.
        </p>
      </LegalSection>

      <LegalSection heading="5. External Video Platforms & Embeds">
        <p>
          KinoVault does not host video files on its servers. All streams (.mp4, .webm, .m3u8) and
          embedded players load directly from third-party origin platforms. When you play a video
          or open an external link, that platform may collect technical usage data under its own
          privacy policy.
        </p>
      </LegalSection>

      <LegalSection heading="6. Security & HTTPS">
        <p>
          In production, traffic to KinoVault is served over encrypted HTTPS with security headers
          enabled (<code>Strict-Transport-Security</code>, <code>X-Content-Type-Options</code>, and safe referrer rules).
          External links and inputs are strictly validated to accept HTTPS URLs only.
        </p>
      </LegalSection>

      <LegalSection heading="7. Children’s Privacy & Updates">
        <p>
          KinoVault is not intended for children under 13 (or the minimum legal age in your region).
          We may update this Privacy Policy from time to time as features change; the date above
          always reflects the latest version.
        </p>
        <p>
          Questions about privacy? Reach us anytime via the{' '}
          <Link to="/contact" className="text-[#E50914] hover:underline">
            Contact page
          </Link>
          .
        </p>
      </LegalSection>
    </LegalLayout>
  );
}
