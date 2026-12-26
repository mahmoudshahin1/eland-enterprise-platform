import React, { useState } from 'react';
import { CheckCircle2, AlertCircle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { Button, Input } from '../ui';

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

  const again = () => {
    setErrorMessage(null);
    setStatusMessage(null);
    setStep(step === 'request' ? 'reset_confirm' : 'request');
  };

  return (
    <div>
      <h1 className="eq-h1 mt-6 text-center">Forgot your password?</h1>
      <p className="mt-1 text-center text-[15px] text-muted">Ask for a one-time code, enter it here and choose a new password.</p>

      <div className="eq-panel mt-6 space-y-4 p-6">
        {errorMessage && (
          <p role="alert" className="flex items-start gap-2 rounded-field border border-error-500 bg-error-50 px-3 py-2 text-[14px] text-error-600">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{errorMessage}</span>
          </p>
        )}
        {statusMessage && (
          <p role="status" className="flex items-start gap-2 rounded-field border border-line bg-brand-50 px-3 py-2 text-[14px] text-ink">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" aria-hidden />
            <span className="min-w-0 break-words">{statusMessage}</span>
          </p>
        )}

        {step === 'request' && (
          <form onSubmit={handleRequestReset} className="space-y-4">
            <label className="eq-label" htmlFor="reset-email">
              Your e-mail
              <Input id="reset-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" />
            </label>
            <Button type="submit" size="lg" block disabled={isSubmitting}>
              {isSubmitting ? 'Sending…' : 'Send me a code'}
            </Button>
          </form>
        )}

        {step === 'reset_confirm' && (
          <form onSubmit={handleConfirmReset} className="space-y-4">
            <label htmlFor="reset-code" className="eq-label">
              Code from the e-mail
              <Input id="reset-code" type="text" required autoComplete="one-time-code" value={resetToken} onChange={(e) => setResetToken(e.target.value)} placeholder="XXXX-XXXX-XXXX-XXXX" />
            </label>
            <label className="eq-label" htmlFor="reset-new">
              New password
              <Input id="reset-new" type="password" required autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
            </label>
            <label className="eq-label" htmlFor="reset-confirm">
              Confirm new password
              <Input id="reset-confirm" type="password" required autoComplete="new-password" value={confirmNewPassword} onChange={(e) => setConfirmNewPassword(e.target.value)} />
            </label>
            <Button type="submit" size="lg" block disabled={isSubmitting}>
              {isSubmitting ? 'Saving…' : 'Save the new password'}
            </Button>
          </form>
        )}

        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="tertiary" onClick={again}>
            {step === 'request' ? 'I already have a code' : 'Send another code'}
          </Button>
          <Button variant="tertiary" onClick={onSwitchToLogin}>
            Return to sign in
          </Button>
        </div>
      </div>
    </div>
  );
};
