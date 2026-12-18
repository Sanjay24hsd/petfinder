import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, Navigate, useLocation } from 'react-router-dom';
import { Bell, Home, Menu, PawPrint, Plus, Search, Siren, User, X } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { useNotifications } from '../lib/notifications';
import { configured } from '../lib/supabase';

const links = [
  ['/identify', 'AI Camera'], ['/feed', 'Community Feed'], ['/pets', 'Find a Pet'], ['/scan', 'Scan / Found'],
  ['/report/lost', 'Report Lost'], ['/match', 'AI Match'], ['/rescue', 'Rescue Network'], ['/stories', 'Success Stories'],
];

export function Navbar() {
  const { user, isAdmin, signOut } = useAuth();
  const { unread } = useNotifications();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);

  const cls = ({ isActive }) => `rounded-full px-3 py-2 text-sm font-bold transition hover:text-nova ${isActive ? 'text-nova' : ''}`;
  return (
    <header className="sticky top-0 z-40 border-b border-cocoa/10 bg-cream/90 backdrop-blur" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
        <Link to="/" className="flex items-center gap-2 font-display text-2xl font-extrabold">
          <span className="grid h-10 w-10 place-items-center rounded-2xl bg-nova text-white"><PawPrint className="h-6 w-6" /></span>PetNova
        </Link>
        <nav className="hidden items-center lg:flex">{links.map(([to, t]) => <NavLink key={to} to={to} className={cls}>{t}</NavLink>)}</nav>
        <div className="hidden items-center gap-2 lg:flex">
          <Link to="/emergency" className="btn !bg-red-600 !px-4 !py-2 text-white"><Siren className="h-4 w-4" />Emergency</Link>
          {user ? (
            <>
              <Link to="/dashboard?tab=notifications" className="relative p-2" aria-label="Notifications">
                <Bell />{unread > 0 && <span className="absolute right-0 top-0 grid h-5 w-5 place-items-center rounded-full bg-nova text-xs text-white">{unread}</span>}
              </Link>
              {isAdmin && <Link to="/admin" className="btn-ghost !px-4 !py-2">Admin</Link>}
              <Link to="/dashboard" className="btn-ghost !px-4 !py-2">Dashboard</Link>
              <button onClick={signOut} className="text-sm font-bold text-cocoa-soft hover:text-nova">Sign out</button>
            </>
          ) : <Link to="/login" className="btn-primary !px-5 !py-2">Sign in</Link>}
        </div>
        <div className="flex items-center gap-1 lg:hidden">
          <Link to="/emergency" aria-label="Emergency" className="grid h-10 w-10 place-items-center rounded-full bg-red-600 text-white"><Siren className="h-5 w-5" /></Link>
          <button className="p-2" onClick={() => setOpen(!open)} aria-label="Menu">{open ? <X /> : <Menu />}</button>
        </div>
      </div>
      {open && (
        <div className="space-y-1 border-t border-cocoa/10 bg-cream px-4 py-3 lg:hidden">
          {links.map(([to, t]) => <NavLink key={to} to={to} className={cls}>{t}</NavLink>)}
          {user ? <>{isAdmin && <NavLink to="/admin" className={cls}>Admin</NavLink>}<button onClick={signOut} className="block px-3 py-2 text-sm font-bold">Sign out</button></>
            : <NavLink to="/login" className={cls}>Sign in / Register</NavLink>}
        </div>
      )}
    </header>
  );
}

/** Phone navigation: the five things people need most, always one thumb-tap away. */
export function BottomNav() {
  const { user } = useAuth();
  const { unread } = useNotifications();
  const item = ({ isActive }) => `flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-bold ${isActive ? 'text-nova' : 'text-cocoa-soft'}`;
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 flex items-end border-t border-cocoa/10 bg-white/95 backdrop-blur lg:hidden" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }} aria-label="Main">
      <NavLink to="/" end className={item}><Home className="h-5 w-5" />Home</NavLink>
      <NavLink to="/pets" className={item}><Search className="h-5 w-5" />Search</NavLink>
      <NavLink to="/report" end className="flex flex-1 justify-center pb-2"><span className="-mt-5 grid h-14 w-14 place-items-center rounded-full bg-nova text-white shadow-card"><Plus className="h-7 w-7" /></span></NavLink>
      <NavLink to={user ? '/dashboard?tab=notifications' : '/login'} className={item}>
        <span className="relative"><Bell className="h-5 w-5" />{unread > 0 && <span className="absolute -right-2 -top-2 grid h-4 min-w-4 place-items-center rounded-full bg-nova px-1 text-[10px] text-white">{unread}</span>}</span>Alerts
      </NavLink>
      <NavLink to={user ? '/dashboard' : '/login'} className={item}><User className="h-5 w-5" />{user ? 'Account' : 'Sign in'}</NavLink>
    </nav>
  );
}

export function Footer() {
  return (
    <footer className="mt-16 bg-cocoa text-cream">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 md:grid-cols-4">
        <div className="md:col-span-2">
          <p className="font-display text-2xl font-extrabold">PetNova</p>
          <p className="mt-2 text-cream/70">Every Paw Deserves to Find Its Way Home.</p>
          <p className="mt-4 text-sm text-cream/50">Built in Bengaluru for pet families across India.</p>
          <a
            href="https://www.instagram.com/petnovasprp"
            target="_blank"
            rel="noreferrer"
            className="mt-3 inline-block text-sm font-bold text-nova-gold hover:underline"
          >
            Instagram: @petnovasprp →
          </a>
        </div>
        <div className="space-y-2 text-sm">
          <p className="font-bold text-nova-gold">Platform</p>
          {[['/pets', 'Find a Pet'], ['/match', 'AI Matching'], ['/rescue', 'Rescue Network'], ['/stories', 'Success Stories']].map(([to, t]) => <Link key={to} to={to} className="block hover:text-nova-gold">{t}</Link>)}
        </div>
        <div className="space-y-2 text-sm">
          <p className="font-bold text-nova-gold">Help</p>
          {[['/care', 'Pet Care & Safety'], ['/emergency', 'Emergency Rescue'], ['/dashboard?tab=pets', 'Register a pet'], ['/dashboard?tab=settings', 'Phone alerts & install']].map(([to, t]) => <Link key={to} to={to} className="block hover:text-nova-gold">{t}</Link>)}
        </div>
      </div>
      <p className="border-t border-cream/10 py-4 text-center text-xs text-cream/50">© {new Date().getFullYear()} PetNova. AI matches are suggestions, not confirmed identities.</p>
    </footer>
  );
}

export function Layout() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return (
    <div className="flex min-h-screen flex-col pb-20 lg:pb-0">
      {!configured && (
        <div className="bg-amber-200 px-4 py-2 text-center text-sm font-bold">
          Supabase is not configured. Copy .env.example to .env and add your project URL and anon key.
        </div>
      )}
      <Navbar />
      <main className="flex-1"><Outlet /></main>
      <Footer />
      <BottomNav />
    </div>
  );
}

/** Signed-in AND e-mail verified. Unverified accounts are sent to the verification page. */
export function Protected({ children, admin }) {
  const { user, isAdmin, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <div className="py-24 text-center">Loading…</div>;
  if (!user) return <Navigate to="/login" state={{ from: loc.pathname + loc.search }} replace />;
  if (!user.email_confirmed_at) return <Navigate to="/verify" replace />;
  if (admin && !isAdmin) return <Navigate to="/" replace />;
  return children;
}
