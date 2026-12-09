import { Suspense, lazy, useEffect } from "react";
import { Toaster } from "@/components/ui/toaster";
import { BrowserRouter as Router, Navigate, Route, Routes } from 'react-router-dom';
import ScrollToTop from './components/ScrollToTop';
import { AuthProvider } from '@/lib/AuthContext';
import Home from './pages/Home';
import { API_BASE } from "@/lib/apiBase";
import { setRobots } from "@/lib/share";
import { isEssentialsRoom } from "@/lib/room";

if (typeof window !== "undefined") {
  fetch(`${API_BASE}/site/visit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: window.location.pathname }),
  }).catch(() => {});
}

// Only the front page is in the entry bundle. Every other route is fetched when
// it is first visited, so a visitor (and a crawler) landing on `/` no longer
// downloads the auth screens, the spare pages and their dependencies before the
// hero can paint.
const Events = lazy(() => import('./pages/Events'));
const Essentials = lazy(() => import('./pages/Essentials'));
const EventDetail = lazy(() => import('./pages/EventDetail'));
const DjProfile = lazy(() => import('./pages/DjProfile'));
const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));
const AuthCallback = lazy(() => import('./pages/AuthCallback'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const Privacy = lazy(() => import('./pages/Privacy'));
const WhatsNew = lazy(() => import('./pages/WhatsNew'));
const Partner = lazy(() => import('./pages/Partner'));

/**
 * Which front page this visit gets.
 *
 * One bundle answers on both domains: essentialsedm.com is the ESSENTIALS
 * page, sonus.essentialsedm.com is the label's site. They share every route
 * underneath — a night and a DJ profile are the same records — and only `/`
 * differs, so this is decided from the hostname rather than the path.
 */
const Landing = isEssentialsRoom() ? Essentials : Home;

/**
 * Unknown client route. nginx answers it with the app shell and a 200, so the
 * page looks like the front page to a crawler; mark it noindex instead of
 * letting every mistyped URL become another indexed copy of `/`.
 */
const UnknownRoute = () => {
  // Runs after the landing page's own effects, so this wins over the default
  // index,follow.
  useEffect(() => {
    setRobots("noindex,follow");
  }, []);
  return <Landing />;
};

/**
 * Public site: the ESSENTIALS page at essentialsedm.com and the SONUS label
 * site at sonus.essentialsedm.com, from one bundle. Auth-gated app lives in
 * apps/web (dashboard) and the mobile app; these pages are public.
 */
const PublicSite = () => (
  <>
    <ScrollToTop />
    <Suspense fallback={null}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/events" element={<Events />} />
        <Route path="/events/:id" element={<EventDetail />} />
        <Route path="/djs/:id" element={<DjProfile />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        {/* Sign-up is Google-only now; old password sign-up links land here. */}
        <Route path="/signup" element={<Navigate to="/register" replace />} />
        <Route path="/sign-up" element={<Navigate to="/register" replace />} />
        <Route path="/auth/callback" element={<AuthCallback />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/whats-new" element={<WhatsNew />} />
        <Route path="/partner" element={<Partner />} />
        <Route path="*" element={<UnknownRoute />} />
      </Routes>
    </Suspense>
    <Toaster />
  </>
);

export default function App() {
  return (
    <Router>
      <AuthProvider>
        <PublicSite />
      </AuthProvider>
    </Router>
  );
}
