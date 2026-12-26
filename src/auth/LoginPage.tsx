import { FormEvent, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { useAuth } from '../context/AuthContext';
import { isDemoAuthenticationAllowed } from '../domain/demoAuth';
import { Button, Input } from '../components/ui';
import { ForgotPasswordForm } from '../components/auth/ForgotPasswordForm';
import { isPostLoginBlocked, resolvePostLoginDestination } from '../app/shellRoutes';
import { UserAccount } from '../types';
import { LoginBackdrop } from './LoginBackdrop';
import { FloatingCard } from './FloatingCard';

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
        (user.userType === 'internal' && from.startsWith('/internal')))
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

  return (
    <div className="relative isolate flex min-h-dvh flex-col overflow-x-hidden">
      <div className="-z-10">
        <LoginBackdrop />
      </div>
      <main className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center px-4 py-8">
        <div className="mb-6 text-center text-white">
          <p className="font-display text-[28px] font-bold leading-tight sm:text-4xl">Energya Digital Platform</p>
          <p className="mt-2 text-[15px]">Design. Configure. Request. All in one platform.</p>
        </div>
        <FloatingCard>
          <BrandLogo className="mx-auto h-20 w-auto" alt="Energya Cables / elsewedy HELAL" />
          {showForgotPassword ? (
            <ForgotPasswordForm onSwitchToLogin={() => setActiveAuthView('login')} />
          ) : (
            <>
              <h1 className="eq-h1 mt-6 text-center">Sign in to your account</h1>
              <p className="mt-1 text-center text-[15px] text-muted">Access the Energya Digital Platform</p>

              <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
                {error && (
                  <p role="alert" className="flex items-start gap-2 rounded-field border border-error-500 bg-error-50 px-3 py-2 text-[14px] text-error-600">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                    <span className="min-w-0 break-words">{error}</span>
                  </p>
                )}
                <label htmlFor="email" className="eq-label">
                  Email or Username
                  <Input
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
                    disabled={loading}
                  />
                </label>
                <div className="eq-label">
                  <label htmlFor="password">Password</label>
                  <div className="relative">
                    <Input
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
                      className="!pe-11"
                      disabled={loading}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute end-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-btn text-muted hover:text-brand-500"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-pressed={showPassword}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
                    </button>
                  </div>
                </div>
                <label className="flex w-fit cursor-pointer items-center gap-2 text-[14px] text-ink">
                  <input type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} className="h-4 w-4" />
                  Remember me
                </label>
                <Button type="submit" size="lg" block disabled={loading}>
                  {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                  {loading ? 'Signing in…' : 'Sign In'}
                </Button>
                <Button variant="tertiary" block onClick={() => setActiveAuthView('forgot_password')}>
                  Forgot password?
                </Button>
              </form>

              <p className="mt-5 text-center text-[14px] text-muted">
                New to Energya Quotation?{' '}
                <a href="mailto:info@energya.com?subject=Energya%20Connect%20access" className="eq-link">
                  Contact us
                </a>
              </p>
            </>
          )}
        </FloatingCard>
      </main>
      <footer className="space-y-2 px-4 pb-6 text-center text-[13px] text-white">
        <nav className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1" aria-label="Legal">
          <a href="#privacy" className="hover:underline">
            Privacy Policy
          </a>
          <span aria-hidden>|</span>
          <a href="#terms" className="hover:underline">
            Terms of Service
          </a>
          <span aria-hidden>|</span>
          <a href="mailto:info@energya.com?subject=Energya%20Connect%20help" className="hover:underline">
            Help &amp; Support
          </a>
        </nav>
        <p>© {new Date().getFullYear()} Energya Cables. All rights reserved.</p>
      </footer>
    </div>
  );
}
