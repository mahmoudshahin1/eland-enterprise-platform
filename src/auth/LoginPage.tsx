import { ComponentType, FormEvent, useEffect, useId, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ChevronDown,
  Eye,
  EyeOff,
  Factory,
  Globe,
  Loader2,
  Lock,
  Mail,
  Monitor,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { useAuth } from '../context/AuthContext';
import { isDemoAuthenticationAllowed } from '../domain/demoAuth';
import { ForgotPasswordForm } from '../components/auth/ForgotPasswordForm';
import { isPostLoginBlocked, resolvePostLoginDestination } from '../app/shellRoutes';
import { UserAccount } from '../types';

const LOGIN_HERO_IMAGE = '/login-cables.jpg';
const FUTURE_LANGUAGES = ['English', 'العربية'] as const;

function safeRedirectFrom(from: unknown): string | null {
  if (typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//')) return null;
  if (from.startsWith('/login')) return null;
  if (from.startsWith('/customer') || from.startsWith('/internal')) return from;
  return null;
}

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    currentUser,
    loginAsUser,
    loginWithJwt,
    logout,
    activeAuthView,
    setActiveAuthView,
  } = useAuth();

  const demoAuthEnabled = isDemoAuthenticationAllowed(
    (import.meta as { env?: { PROD?: boolean } }).env?.PROD ? 'production' : process.env.NODE_ENV
  );

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [language, setLanguage] = useState<(typeof FUTURE_LANGUAGES)[number]>('English');
  const [languageOpen, setLanguageOpen] = useState(false);
  const languageMenuId = useId();
  const languageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!currentUser) return;
    const dest = resolvePostLoginDestination(currentUser);
    if (!isPostLoginBlocked(dest)) return;
    const message = dest.message;
    void (async () => {
      await logout();
      setError(message);
    })();
  }, [currentUser, logout]);

  useEffect(() => {
    if (!languageOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (!languageRef.current?.contains(event.target as Node)) setLanguageOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLanguageOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [languageOpen]);

  const finishLogin = async (user: UserAccount) => {
    const dest = resolvePostLoginDestination(user);
    if (isPostLoginBlocked(dest)) {
      const message = dest.message;
      await logout();
      setError(message);
      return;
    }
    const from = safeRedirectFrom((location.state as { from?: string } | null)?.from);
    const compatibleFrom =
      from &&
      ((user.userType === 'customer' && from.startsWith('/customer')) ||
        (user.userType === 'internal' && (from.startsWith('/internal') || from.startsWith('/v2'))))
        ? from
        : null;
    navigate(compatibleFrom ?? dest.path, { replace: true });
  };

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const identifier = email.trim();
    if (!identifier || !password) {
      setError('Please enter your email and password.');
      return;
    }
    setLoading(true);
    const res = await loginWithJwt(identifier, password, rememberMe);
    setLoading(false);
    if (res.success && res.user) {
      await finishLogin(res.user);
    } else {
      setError(res.message || 'Invalid email or password.');
    }
  }



  const showForgotPassword = activeAuthView === 'forgot_password';
  const fieldClass =
    'w-full h-11 rounded-none border border-slate-200 bg-slate-50/60 ps-10 pe-3 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-brand-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30 disabled:bg-slate-50 transition-all';

  const languageSelector = (
    <div className="relative" ref={languageRef}>
      <button
        type="button"
        className="inline-flex h-9 items-center gap-1.5 rounded-none border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 shadow-xs hover:border-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30"
        aria-haspopup="listbox"
        aria-expanded={languageOpen}
        aria-controls={languageMenuId}
        onClick={() => setLanguageOpen((open) => !open)}
      >
        <Globe className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
        <span>{language}</span>
        <ChevronDown className="h-3 w-3 text-slate-400" aria-hidden="true" />
      </button>
      {languageOpen && (
        <ul
          id={languageMenuId}
          role="listbox"
          aria-label="Language"
          className="absolute end-0 z-20 mt-1 w-36 overflow-hidden rounded-none border border-slate-200 bg-white py-1 shadow-lg"
        >
          {FUTURE_LANGUAGES.map((lang) => (
            <li key={lang} role="option" aria-selected={language === lang}>
              <button
                type="button"
                className={`w-full px-3 py-2 text-left text-xs hover:bg-slate-50 ${
                  language === lang ? 'font-semibold text-brand-700' : 'text-slate-700'
                }`}
                onClick={() => {
                  setLanguage(lang);
                  setLanguageOpen(false);
                }}
              >
                {lang}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <div className="relative min-h-dvh overflow-x-hidden bg-white">
      <div className="relative grid min-h-dvh lg:grid-cols-2 xl:grid-cols-[minmax(0,1.15fr)_minmax(400px,0.85fr)]">
        {/* LEFT PANEL */}
        <aside className="relative hidden overflow-hidden lg:flex flex-col justify-between p-10 xl:p-16">
          {/* Background Image */}
          <img
            src={LOGIN_HERO_IMAGE}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
          />
          {/* Subtle natural overlay - not heavy dark blue */}
          <div className="absolute inset-0 bg-brand-900/78" />

          {/* Slanted / Diagonal Divider */}
          <div
            className="pointer-events-none absolute inset-y-0 right-0 w-[14%] bg-white"
            style={{ clipPath: 'polygon(100% 0, 100% 100%, 0 100%)' }}
            aria-hidden="true"
          />

          {/* Content */}
          <div className="relative z-10 flex w-full max-w-xl flex-col justify-between h-full">
            <div>
              {/* Original Energya Logo directly on image without white box */}
              <BrandLogo className="h-24 w-auto xl:h-28" alt="Energya Cables / elsewedy HELAL" />

              <h1 className="mt-10 font-display text-4xl font-bold leading-tight tracking-tight text-white xl:text-5xl">
                Energya Digital Platform
              </h1>
              <p className="mt-3 max-w-md text-base leading-relaxed text-white/90 xl:text-lg">
                Design. Configure. Request. All in one platform.
              </p>

              <ul className="mt-10 space-y-4">
                <HeroFeature icon={Monitor} label="Modern & Professional UI" />
                <HeroFeature icon={Factory} label="Manufacturing Focused" />
                <HeroFeature icon={ShieldCheck} label="Standards Compliant" />
                <HeroFeature icon={Smartphone} label="Responsive & Secure" />
              </ul>
            </div>

            {/* Bottom Line: Accent line + Slogan */}
            <p className="mt-12 flex items-center gap-3 text-sm font-medium tracking-wide text-white">
              <span className="h-0.5 w-10 shrink-0 bg-accent-500" aria-hidden="true" />
              Building a Stronger, Safer World
            </p>
          </div>
        </aside>

        {/* RIGHT PANEL */}
        <main className="relative flex min-h-dvh flex-col justify-between p-6 sm:p-8 lg:p-12 bg-white">
          {/* Header row: Mobile Logo + Language Selector */}
          <div className="flex items-center justify-between lg:justify-end w-full">
            <div className="lg:hidden">
              <BrandLogo className="h-16 w-auto sm:h-20" alt="Energya Cables / elsewedy HELAL" />
            </div>
            {languageSelector}
          </div>

          {/* Center Form: Placed directly on the white background without card container */}
          <div className="my-auto w-full max-w-[420px] mx-auto py-6">
            {showForgotPassword ? (
              <div className="rounded-none bg-brand-900 p-5 text-white">
                <ForgotPasswordForm onSwitchToLogin={() => setActiveAuthView('login')} />
              </div>
            ) : (
              <>
                <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                  Sign in to your account
                </h2>
                <p className="mt-1.5 text-xs sm:text-sm text-slate-500">
                  Access the Energya Digital Platform
                </p>

                {error && (
                  <div
                    role="alert"
                    className="mt-4 flex items-start gap-2 rounded-none border border-red-200 bg-red-50 p-3 text-xs sm:text-sm text-red-700"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
                    <div>
                      <label htmlFor="email" className="mb-1.5 block text-xs font-semibold text-slate-700">
                        Email or Username
                      </label>
                      <div className="relative">
                        <Mail className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                        <input
                          id="email"
                          type="text"
                          autoComplete="username"
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            if (error) setError(null);
                          }}
                          placeholder="Email or Username"
                          aria-invalid={Boolean(error)}
                          className={fieldClass}
                          disabled={loading}
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="password" className="mb-1.5 block text-xs font-semibold text-slate-700">
                        Password
                      </label>
                      <div className="relative">
                        <Lock className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                        <input
                          id="password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            if (error) setError(null);
                          }}
                          placeholder="Password"
                          aria-invalid={Boolean(error)}
                          className={`${fieldClass} pe-11`}
                          disabled={loading}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute end-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-none text-slate-400 hover:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30"
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          aria-pressed={showPassword}
                        >
                          {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 pt-1">
                      <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          className="h-4 w-4 rounded-none border-slate-300 text-brand-600 focus:ring-brand-500/30"
                        />
                        <span>Remember me</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setActiveAuthView('forgot_password')}
                        className="text-xs font-semibold text-brand-600 hover:text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30"
                      >
                        Forgot password?
                      </button>
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-none bg-brand-600 py-3 text-sm font-semibold text-white transition-all hover:bg-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                      {loading ? 'Signing in…' : 'Sign In'}
                    </button>
                  </form>

                  <p className="mt-5 text-center text-xs text-slate-500">
                    New to Energya Quotation?{' '}
                    <a
                      href="mailto:info@energya.com?subject=Energya%20Connect%20access"
                      className="font-semibold text-brand-600 hover:text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30"
                    >
                      Contact us
                    </a>
                  </p>
                </>
              )}
          </div>

          {/* Footer Legal Links */}
          <nav
            className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-slate-500"
            aria-label="Legal"
          >
            <a href="#privacy" className="hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30">
              Privacy Policy
            </a>
            <span aria-hidden="true" className="text-slate-300">|</span>
            <a href="#terms" className="hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30">
              Terms of Service
            </a>
            <span aria-hidden="true" className="text-slate-300">|</span>
            <a
              href="mailto:info@energya.com?subject=Energya%20Connect%20help"
              className="hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30"
            >
              Help &amp; Support
            </a>
          </nav>
        </main>
      </div>
    </div>
  );
}

function HeroFeature({
  icon: Icon,
  label,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
}) {
  return (
    <li className="flex items-center gap-3 text-white">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-none border border-white/35">
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <span className="text-sm font-medium">{label}</span>
    </li>
  );
}
