import { useState } from 'react';
import { shouldShowOutstreamAd } from '../shared/adPlacement.ts';
import { AdConfigProvider, useAdConfig } from './lib/adConfig.tsx';
import { Link, RouterProvider, useRouter } from './lib/router.tsx';
import { AgeGate, persistAgeVerified, readAgeVerified } from './components/AgeGate.tsx';
import { Footer } from './components/Footer.tsx';
import { Navbar } from './components/Navbar.tsx';
import { OutstreamVideoSlider } from './components/OutstreamVideoSlider.tsx';
import { AdminPage } from './pages/AdminPage.tsx';
import { CategoriesPage } from './pages/CategoriesPage.tsx';
import { ChannelProfilePage } from './pages/ChannelProfilePage.tsx';
import { ChannelsPage } from './pages/ChannelsPage.tsx';
import { ContactPage } from './pages/ContactPage.tsx';
import { DmcaPage } from './pages/DmcaPage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { ModelProfilePage } from './pages/ModelProfilePage.tsx';
import { ModelsPage } from './pages/ModelsPage.tsx';
import { PrivacyPolicyPage } from './pages/PrivacyPolicyPage.tsx';
import { SearchPage } from './pages/SearchPage.tsx';
import { ShortsPage } from './pages/ShortsPage.tsx';
import { TermsPage } from './pages/TermsPage.tsx';
import { TrendingPage } from './pages/TrendingPage.tsx';
import { WatchPage } from './pages/WatchPage.tsx';

function AppRoutes() {
  const { pathname } = useRouter();
  const { adConfig } = useAdConfig();
  const [ageVerified, setAgeVerified] = useState<boolean>(() => readAgeVerified());

  const handleAgeConfirm = () => {
    persistAgeVerified();
    setAgeVerified(true);
  };

  if (!ageVerified) {
    if (pathname === '/privacy' || pathname === '/terms') {
      return (
        <div className="flex min-h-screen flex-col bg-[#09090D] text-[#F8FAFC]">
          <div className="border-b border-[#1F1F2E] bg-[#12121A] px-4 py-3 text-center text-sm">
            <Link to="/" className="font-semibold text-[#E50914] hover:underline">
              &larr; Back to Age Verification
            </Link>
          </div>
          <main className="flex-1">
            {pathname === '/privacy' ? <PrivacyPolicyPage /> : <TermsPage />}
          </main>
        </div>
      );
    }
    return <AgeGate onConfirm={handleAgeConfirm} />;
  }

  const renderPage = () => {
    if (pathname === '/' || pathname === '') return <HomePage />;
    if (pathname === '/trending') return <TrendingPage />;
    if (pathname === '/categories') return <CategoriesPage />;
    if (pathname === '/models') return <ModelsPage />;
    if (pathname.startsWith('/models/')) {
      const slug = decodeURIComponent(pathname.slice('/models/'.length).split('/')[0] || '');
      return <ModelProfilePage slug={slug} />;
    }
    if (pathname === '/channels') return <ChannelsPage />;
    if (pathname.startsWith('/channels/')) {
      const slug = decodeURIComponent(pathname.slice('/channels/'.length).split('/')[0] || '');
      return <ChannelProfilePage slug={slug} />;
    }
    if (pathname === '/shorts') return <ShortsPage />;
    if (pathname.startsWith('/watch/')) {
      const id = decodeURIComponent(pathname.slice('/watch/'.length).split('/')[0] || '');
      return <WatchPage videoId={id} />;
    }
    if (pathname === '/search') return <SearchPage />;
    if (pathname === '/privacy') return <PrivacyPolicyPage />;
    if (pathname === '/terms') return <TermsPage />;
    if (pathname === '/dmca') return <DmcaPage />;
    if (pathname === '/contact') return <ContactPage />;
    if (pathname === '/trgxgrt') return <AdminPage />;
    return <HomePage />;
  };

  const isShorts = pathname === '/shorts';
  const showOutstream = shouldShowOutstreamAd(pathname);

  return (
    <div className={`flex min-h-screen flex-col text-[#F8FAFC] ${isShorts ? 'bg-black' : 'bg-[#09090D]'}`}>
      <Navbar />
      <main className="flex-1">{renderPage()}</main>
      {!isShorts && <Footer />}
      <OutstreamVideoSlider
        enabled={adConfig.outstream_enabled}
        code={adConfig.outstream_code}
        visible={showOutstream}
      />
    </div>
  );
}

export default function App() {
  return (
    <RouterProvider>
      <AdConfigProvider>
        <AppRoutes />
      </AdConfigProvider>
    </RouterProvider>
  );
}
