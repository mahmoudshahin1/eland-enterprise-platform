import React, { useState } from 'react';
import { KeyRound, Mail, ArrowRight, CheckCircle2, AlertCircle, Lock } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

interface ForgotPasswordFormProps {
  onSwitchToLogin: () => void;
}

export const ForgotPasswordForm: React.FC<ForgotPasswordFormProps> = ({ onSwitchToLogin }) => {
  const { forgotPasswordJwt, resetPasswordJwt } = useAuth();
  
  const [step, setStep] = useState<'request' | 'reset_confirm'>('request');
  const [email, setEmail] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    setIsSubmitting(true);

    const res = await forgotPasswordJwt(email);
    setIsSubmitting(false);

    if (res.success) {
      setStatusMessage(res.message || 'If this address has an account, a code is on its way to it.');
      if (res.mailReady) setStep('reset_confirm');
    } else {
      setErrorMessage(res.message || 'Error processing password reset');
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);

    if (newPassword !== confirmNewPassword) {
      setErrorMessage('Passwords do not match');
      return;
    }

    if (newPassword.length < 8) {
      setErrorMessage('Password must be at least 8 characters long');
      return;
    }

    setIsSubmitting(true);
    const res = await resetPasswordJwt(resetToken, newPassword);
    setIsSubmitting(false);

    if (res.success) {
      setStatusMessage('Password updated successfully! You can now sign in with your new password.');
      setTimeout(() => {
        onSwitchToLogin();
      }, 2000);
    } else {
      setErrorMessage(res.message || 'Failed to update password');
    }
  };

  return (
    <div className="space-y-5 animate-fadeIn">
      <div className="bg-brand-500/10 p-4 rounded-panel border border-brand-500/20 text-brand-100">
        <h3 className="font-bold text-sm text-white flex items-center">
          <KeyRound className="h-4 w-4 mr-1.5 text-accent-300" />
          Forgot your password?
        </h3>
        <p className="text-xs text-slate-300 mt-0.5">
          We send a one-time code to your e-mail. Enter it here and choose a new password.
        </p>
      </div>

      {errorMessage && (
        <div className="p-3 bg-red-500/10 border border-red-500/30 text-red-300 rounded-panel text-xs flex items-center space-x-2">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
          <span>{errorMessage}</span>
        </div>
      )}

      {statusMessage && (
        <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 rounded-panel text-xs flex items-center space-x-2">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{statusMessage}</span>
        </div>
      )}

      {step === 'request' && (
        <form onSubmit={handleRequestReset} className="space-y-4 text-xs">
          <div>
            <label className="block font-bold text-slate-300 mb-1">Your e-mail</label>
            <div className="relative">
              <Mail className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                className="w-full bg-brand-900 border border-slate-700 rounded-field py-2 pl-9 pr-3 text-white font-medium focus:ring-2 focus:ring-brand-500 outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-3 rounded-btn bg-accent-500 text-white font-bold transition-all flex items-center justify-center space-x-2 text-sm disabled:opacity-50"
          >
            <span>{isSubmitting ? 'Sending...' : 'Send me a code'}</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>
      )}

      {step === 'reset_confirm' && (
        <form onSubmit={handleConfirmReset} className="space-y-4 text-xs">
          <div>
            <label htmlFor="reset-code" className="block font-bold text-slate-300 mb-1">Code from the e-mail</label>
            <input
              id="reset-code"
              type="text"
              required
              autoComplete="one-time-code"
              value={resetToken}
              onChange={(e) => setResetToken(e.target.value)}
              placeholder="XXXX-XXXX-XXXX-XXXX"
              className="w-full bg-brand-900 border border-slate-700 rounded-field py-2 px-3 text-white font-mono focus:ring-2 focus:ring-brand-500 outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-300 mb-1">New Password</label>
              <div className="relative">
                <Lock className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full bg-brand-900 border border-slate-700 rounded-field py-2 pl-9 pr-3 text-white font-medium focus:ring-2 focus:ring-brand-500 outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-300 mb-1">Confirm New Password</label>
              <div className="relative">
                <Lock className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                <input
                  type="password"
                  required
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full bg-brand-900 border border-slate-700 rounded-field py-2 pl-9 pr-3 text-white font-medium focus:ring-2 focus:ring-brand-500 outline-none"
                />
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-3 rounded-btn bg-emerald-600 text-white font-bold transition-all flex items-center justify-center space-x-2 text-sm disabled:opacity-50"
          >
            <span>{isSubmitting ? 'Saving...' : 'Save the new password'}</span>
            <CheckCircle2 className="h-4 w-4" />
          </button>
        </form>
      )}

      <div className="text-center pt-2 space-x-4">
        <button
          type="button"
          onClick={() => {
            setErrorMessage(null);
            setStatusMessage(null);
            setStep(step === 'request' ? 'reset_confirm' : 'request');
          }}
          className="text-xs text-slate-400 hover:text-white font-semibold transition-colors"
        >
          {step === 'request' ? 'I already have a code' : 'Send another code'}
        </button>
        <button
          type="button"
          onClick={onSwitchToLogin}
          className="text-xs text-slate-400 hover:text-white font-semibold transition-colors"
        >
          Return to Login
        </button>
      </div>
    </div>
  );
};
