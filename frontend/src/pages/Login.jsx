import { useState } from 'react';
import { useNavigate, useLocation, Navigate } from 'react-router-dom';
import { configured, supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { Field } from '../components/Common';

const PHONE = /^(\+91[\s-]?)?[6-9]\d{9}$/;
const CONFIGURATION_ERROR = 'Account services are not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to frontend/.env, then restart the app.';

export default function Login() {
  const { user } = useAuth();
  const nav = useNavigate();
  const from = useLocation().state?.from || '/dashboard';
  const [mode, setMode] = useState('login');
  const [f, setF] = useState({ email: '', password: '', full_name: '', phone: '', location: 'Bengaluru' });
  const [roles, setRoles] = useState({ pet_owner: true, community_user: true });
  const [msg, setMsg] = useState('');
  const [sent, setSent] = useState(false);
  const [otp, setOtp] = useState('');
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const toggleRole = (k) => setRoles((prev) => (!prev[k] ? { ...prev, [k]: true } : prev.pet_owner && prev.community_user ? { ...prev, [k]: false } : prev));
  if (user?.email_confirmed_at) return <Navigate to={from} replace />;
  if (user) return <Navigate to="/verify" replace />;

  async function submit(e) {
    e.preventDefault(); setMsg(''); setUnconfirmed(false);
    if (!configured) return setMsg(CONFIGURATION_ERROR);
    if (mode === 'signup' && !PHONE.test(f.phone.trim())) return setMsg('Enter a valid 10-digit Indian mobile number.');
    setBusy(true);
    try {
      const account_roles = [...(roles.pet_owner ? ['pet_owner'] : []), ...(roles.community_user ? ['community_user'] : [])];
      const res = mode === 'login'
        ? await supabase.auth.signInWithPassword({ email: f.email, password: f.password })
        : await supabase.auth.signUp({ email: f.email, password: f.password, options: { emailRedirectTo: `${window.location.origin}/welcome`, data: { full_name: f.full_name, phone: f.phone.trim(), city: f.location.trim() || 'Bengaluru', location: f.location.trim() || 'Bengaluru', account_roles } } });
      if (res.error) {
        if (/confirm/i.test(res.error.message)) setUnconfirmed(true);
        if (/rate limit|email rate/i.test(res.error.message)) {
          return setMsg(`${res.error.message} — Supabase's default built-in emailer allows only 2 auth emails/hour. Wait ~1 hour, configure Custom SMTP in Supabase Authentication, or confirm the user manually in Supabase Dashboard → Authentication → Users.`);
        }
        return setMsg(res.error.message);
      }
      // Supabase returns identities: [] without sending an email if this email already exists.
      if (mode === 'signup' && Array.isArray(res.data?.user?.identities) && res.data.user.identities.length === 0) {
        setUnconfirmed(true);
        return setMsg('An account with this email already exists, so no new signup email was sent. Try signing in, or tap "Resend verification e-mail" below if it is not verified yet.');
      }
      if (mode === 'signup' && !res.data.session) return setSent(true);   // account created, waiting for e-mail confirmation
      nav(mode === 'signup' ? '/welcome' : from);
    } catch (error) {
      setMsg(error instanceof Error ? error.message : 'Could not reach the account service. Check your connection and Supabase configuration.');
    } finally {
      setBusy(false);
    }
  }

  const resend = async () => {
    if (!configured) return setMsg(CONFIGURATION_ERROR);
    setBusy(true);
    try {
      const { error } = await supabase.auth.resend({ type: 'signup', email: f.email, options: { emailRedirectTo: `${window.location.origin}/welcome` } });
      if (error) {
        setMsg(/rate limit|email rate/i.test(error.message)
          ? `${error.message} — Supabase's free built-in SMTP is limited to 2 emails/hour. Configure Custom SMTP or verify the user under Supabase Dashboard → Authentication → Users.`
          : error.message);
      } else {
        setMsg('Verification e-mail sent again. Check Inbox, Spam, and Promotions folders.');
      }
    } finally {
      setBusy(false);
    }
  };

  async function verifyCode(e) {
    e.preventDefault();
    if (!otp.trim()) return;
    setBusy(true);
    setMsg('');
    try {
      const { error } = await supabase.auth.verifyOtp({ email: f.email, token: otp.trim(), type: 'signup' });
      if (error) return setMsg(error.message);
      nav('/welcome');
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    if (!configured) return setMsg(CONFIGURATION_ERROR);
    if (!f.email) return setMsg('Enter your email first.');
    const { error } = await supabase.auth.resetPasswordForEmail(f.email, { redirectTo: window.location.origin });
    setMsg(error ? error.message : 'Password reset email sent. Check your inbox and spam folder, then open the link in this browser.');
  }

  if (sent) {
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <div className="card space-y-4 text-center">
          <p className="text-5xl">📬</p>
          <h1 className="text-3xl font-extrabold">Verify your email</h1>
          <p className="text-cocoa-soft">We sent a confirmation link to <b>{f.email}</b> (verification is via email, not SMS). Check Inbox, Spam, and Promotions.</p>
          <p className="rounded-2xl bg-amber-50 p-3 text-left text-xs text-amber-900">
            <b>Checking Gmail on your phone?</b> A <code>http://localhost:5173</code> link will not open on a mobile phone unless opened on this PC browser. Either open the email link on this PC, or enter a 6-digit email code below if your Supabase email template includes <code>{'{{ .Token }}'}</code>.
          </p>
          <form onSubmit={verifyCode} className="flex gap-2">
            <input className="input flex-1 text-center font-mono tracking-widest" maxLength={8} placeholder="6-digit code (optional)" value={otp} onChange={(e) => setOtp(e.target.value)} />
            <button type="submit" disabled={busy || !otp.trim()} className="btn-ghost !px-4 text-sm">Verify code</button>
          </form>
          {msg && <p className="rounded-2xl bg-sand p-3 text-sm">{msg}</p>}
          <button type="button" onClick={resend} disabled={busy} className="btn-ghost w-full">{busy ? 'Sending…' : 'Resend e-mail'}</button>
          <button onClick={() => { setSent(false); setMode('login'); setMsg(''); }} className="btn-primary w-full">I verified, sign in</button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <form onSubmit={submit} className="card space-y-4">
        <h1 className="text-3xl font-extrabold">{mode === 'login' ? 'Welcome back' : 'Join PetNova'}</h1>
        {!configured && <p role="alert" className="rounded-2xl bg-amber-100 p-3 text-sm">Account service is not configured. Add your Supabase project URL and public anon key to <code>frontend/.env</code>, then restart the app.</p>}
        {mode === 'signup' && <>
          <Field label="Full name"><input className="input" required autoComplete="name" value={f.full_name} onChange={set('full_name')} /></Field>
          <Field label="Mobile number" hint="Private. Never shown publicly."><input className="input" required type="tel" inputMode="tel" autoComplete="tel" placeholder="98765 43210" value={f.phone} onChange={set('phone')} /></Field>
          <Field label="Location (City / Neighbourhood)"><input className="input" value={f.location} onChange={set('location')} placeholder="e.g. Indiranagar, Bengaluru" /></Field>
          <div>
            <span className="label">Account roles</span>
            <div className="grid grid-cols-2 gap-2">
              <label className={`flex cursor-pointer items-center gap-2 rounded-2xl border p-2.5 text-xs font-bold ${roles.pet_owner ? 'border-nova bg-nova/10 text-nova-dark' : 'border-cocoa/15'}`}>
                <input type="checkbox" checked={roles.pet_owner} onChange={() => toggleRole('pet_owner')} /> Pet Owner
              </label>
              <label className={`flex cursor-pointer items-center gap-2 rounded-2xl border p-2.5 text-xs font-bold ${roles.community_user ? 'border-nova bg-nova/10 text-nova-dark' : 'border-cocoa/15'}`}>
                <input type="checkbox" checked={roles.community_user} onChange={() => toggleRole('community_user')} /> Community Finder
              </label>
            </div>
          </div>
        </>}
        <Field label="Email"><input type="email" className="input" required autoComplete="email" value={f.email} onChange={set('email')} /></Field>
        <Field label="Password" hint={mode === 'signup' ? 'At least 8 characters.' : undefined}><input type="password" minLength={mode === 'signup' ? 8 : 6} className="input" required autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={f.password} onChange={set('password')} /></Field>
        {msg && <p className="rounded-2xl bg-sand p-3 text-sm">{msg}</p>}
        {unconfirmed && <button type="button" onClick={resend} className="btn-ghost w-full">Resend verification e-mail</button>}
        <button className="btn-primary w-full" disabled={busy || !configured}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
        <div className="flex justify-between text-sm font-bold text-nova">
          <button type="button" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setMsg(''); }}>{mode === 'login' ? 'Create an account' : 'I already have an account'}</button>
          {mode === 'login' && <button type="button" onClick={reset}>Forgot password?</button>}
        </div>
        {mode === 'signup' && <p className="text-xs text-cocoa-soft">After sign-up you must confirm your e-mail before you can register pets, file reports or contact other members. One account can register any number of pets.</p>}
      </form>
    </div>
  );
}
