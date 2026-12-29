import { Link } from '../lib/router.tsx';
import { useAdConfig } from '../lib/adConfig.tsx';
import { BannerAdSlot } from './AdSlots.tsx';

export function Footer() {
  const { adConfig } = useAdConfig();

  return (
    <footer className="mt-16 border-t border-[#1F1F2E] bg-[#09090D] pb-20 md:pb-10">
      <div className="mx-auto max-w-[1440px] px-4 md:px-8 py-10 space-y-8">
        {adConfig.banner_footer_enabled && (
          <BannerAdSlot
            label="Footer Sponsor Banner"
            code={adConfig.banner_footer_code}
            heightClass="h-[90px]"
          />
        )}

        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6">
          <div className="space-y-1.5">
            <Link to="/" className="text-base font-bold tracking-tight text-[#F8FAFC]">
              KinoVault
            </Link>
            <p className="text-xs text-[#94A3B8] max-w-md">
              Standalone zero-cloud streaming catalog playing external direct streams and official embeds.
            </p>
          </div>

          <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#94A3B8]">
            <Link to="/" className="hover:text-[#F8FAFC] transition-colors">Home</Link>
            <Link to="/trending" className="hover:text-[#F8FAFC] transition-colors">Trending</Link>
            <Link to="/categories" className="hover:text-[#F8FAFC] transition-colors">Categories</Link>
            <Link to="/models" className="hover:text-[#F8FAFC] transition-colors">Models</Link>
            <Link to="/channels" className="hover:text-[#F8FAFC] transition-colors">Channels</Link>
            <Link to="/shorts" className="hover:text-[#F8FAFC] transition-colors">Shorts</Link>
          </nav>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-t border-[#1F1F2E]/70 pt-5">
          <nav aria-label="Legal navigation" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#94A3B8]">
            <Link to="/privacy" className="hover:text-[#F8FAFC] transition-colors">Privacy Policy</Link>
            <Link to="/terms" className="hover:text-[#F8FAFC] transition-colors">Terms of Service</Link>
            <Link to="/dmca" className="hover:text-[#F8FAFC] transition-colors">DMCA</Link>
            <Link to="/contact" className="hover:text-[#F8FAFC] transition-colors">Contact</Link>
          </nav>

          <p className="text-[11px] text-[#94A3B8]/70">
            © {new Date().getFullYear()} KinoVault. All media links remain hosted on their respective origin platforms.
          </p>
        </div>
      </div>
    </footer>
  );
}
