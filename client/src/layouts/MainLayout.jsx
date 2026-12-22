import { Outlet, useLocation } from 'react-router-dom';
import Header from '../components/layout/Header';
import UpdateBar from '../components/common/UpdateBar';
import AppUpdateGate from '../components/common/AppUpdateGate';
import DevicePermissions from '../components/common/DevicePermissions';
import Footer from '../components/layout/Footer';
import BottomNav from '../components/layout/BottomNav';
import BackButton from '../components/common/BackButton';
import SbcVerified from '../components/common/SbcVerified';
import usePageTitle from '../hooks/usePageTitle';
import AppDownloadBar from '../components/common/AppDownloadBar';

export default function MainLayout() {
  usePageTitle('main.site-main');
  // AYK-471: the floating «متجر موثّق», except in the chats, where it would cover the typing box.
  // AYK-476 (the owner: «احذف الدعم الفني الواتس اب العائمة، ويُكتفى باللي بالفوتر»): no floating WhatsApp.
  const { pathname } = useLocation();
  const floatSupport = !pathname.startsWith('/chat');
  return (
    <>
      <Header />
      <AppDownloadBar />
      <UpdateBar />
      <AppUpdateGate />
      <DevicePermissions variant="bar" />
      {/* AYK-349: the footer under it already keeps clear of the bottom bar; no second gap here. */}
      <main className="site-main">
        <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8 pt-3">
          <BackButton />
        </div>
        <Outlet />
      </main>
      <Footer />
      <BottomNav />
      {floatSupport && <SbcVerified />}
    </>
  );
}
