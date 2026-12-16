'use client';

import React, { useState } from 'react';
import styles from './LoginRegisterModal.module.css';
import { ensureWalletExists, issueRegistrationBonusForUser } from '@/services/wallet.service';
import { processReferralJoinForNewUser } from '@/services/referral.service';
import {
  bootstrapSession,
  currentUserHasPassword,
  isValidEmail,
  normalizeEmail,
  registerProfile,
  sendEmailOtp,
  setUserPassword,
  signInWithPassword,
  storeSessionProfile,
  validateNewPassword,
  verifyEmailOtp,
} from '@/services/auth.service';
import { signOut } from '@/lib/auth/client';
import { useTenant } from '@/lib/tenant/context';
import type { WalletUserType } from '@/types/wallet';
import type { RegisterableRole, SessionProfile } from '@/lib/auth/types';

type Phase = 'login-password' | 'login-email' | 'set-password' | 'login-otp' | 'register-role' | 'register-details' | 'success';
type UserRole = RegisterableRole;

interface LoginRegisterModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function LoginRegisterModal({
  isOpen,
  onClose,
}: LoginRegisterModalProps) {
  const tenantConfig = useTenant();
  const tenantId = tenantConfig.id;
  const basePath = `/${tenantId}`;
  const professionalLabel = tenantConfig.roles.professional;
  const individualLabel = tenantConfig.roles.individual;

  const [phase, setPhase] = useState<Phase>('login-password');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetMode, setResetMode] = useState(false);
  const [role, setRole] = useState<UserRole | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [position, setPosition] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [adminPortalUrl, setAdminPortalUrl] = useState('');
  const [info, setInfo] = useState('');
  const [userNotFound, setUserNotFound] = useState(false);

  function finishLogin(profile: SessionProfile) {
    storeSessionProfile(profile);
    setPhase('success');
    setTimeout(() => {
      window.location.href = `${basePath}/dashboard`;
    }, 500);
  }

  async function handleSendOtp() {
    setError('');
    setAdminPortalUrl('');
    setInfo('');
    setUserNotFound(false);

    if (!isValidEmail(email)) {
      setError('Please enter a valid email address.');
      return;
    }

    setBusy(true);
    try {
      await sendEmailOtp(email);
      setOtp('');
      setPhase('login-otp');
      setInfo('We emailed you a login code. Enter it below.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function resetMessages() {
    setError('');
    setAdminPortalUrl('');
    setInfo('');
    setUserNotFound(false);
  }

  // Runs once a session exists: resolves the profile and routes to the dashboard, registration, or the admin hint.
  async function completeSignIn() {
    const result = await bootstrapSession(tenantId);

    if (result.status === 'no-profile') {
      setUserNotFound(true);
      setInfo('No account found for this email. Register now to continue.');
      return;
    }

    if (result.status === 'wrong-studio') {
      setError('This email is already registered with a different studio.');
      return;
    }

    const { profile, claimed } = result;

    if (profile.role === 'superadmin') {
      await signOut();
      setAdminPortalUrl(`${window.location.origin}/admin`);
      return;
    }

    // Fresh invitation claim gets the registration bonus; returning users only need a wallet to exist.
    try {
      if (claimed) {
        await issueRegistrationBonusForUser({ userId: profile.id, tenantId });
      } else {
        await ensureWalletExists({
          userId: profile.id,
          lookupUserIds: [profile.id],
          tenantId,
          userType: profile.role as WalletUserType,
          userName: profile.name,
        });
      }
    } catch (walletErr) {
      console.warn('[TenantAuthModal] wallet provisioning failed', (walletErr as Error).message);
    }

    finishLogin(profile);
  }

  async function handleVerifyOtp() {
    resetMessages();
    if (otp.trim().length < 6) {
      setError('Please enter the full code from your email.');
      return;
    }

    setBusy(true);
    try {
      await verifyEmailOtp(email, otp);
      if (resetMode || !(await currentUserHasPassword())) {
        setNewPassword('');
        setConfirmPassword('');
        setPhase('set-password');
        return;
      }
      await completeSignIn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSetPassword() {
    resetMessages();
    const problem = validateNewPassword(newPassword, confirmPassword);
    if (problem) {
      setError(problem);
      return;
    }

    setBusy(true);
    try {
      await setUserPassword(newPassword);
      setResetMode(false);
      await completeSignIn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handlePasswordLogin() {
    resetMessages();
    if (!isValidEmail(email)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    setBusy(true);
    try {
      await signInWithPassword(email, password);
      await completeSignIn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function startCodeFlow(reset: boolean) {
    resetMessages();
    setResetMode(reset);
    setPassword('');
    setPhase('login-email');
  }

  async function handleRegister() {
    setError('');
    setInfo('');

    if (!role) {
      setError('Please select your role.');
      return;
    }
    if (!name.trim()) {
      setError('Please enter your name.');
      return;
    }
    if (role === 'company' && !companyName.trim()) {
      setError('Please enter your company name.');
      return;
    }

    setBusy(true);
    try {
      const profile = await registerProfile({
        tenantId,
        userType: role,
        fullName: name.trim(),
        phone: phone.trim() || undefined,
        companyName: role === 'company' ? companyName.trim() : undefined,
        position: position.trim() || undefined,
      });

      try {
        await issueRegistrationBonusForUser({ userId: profile.id, tenantId });
      } catch (bonusErr) {
        console.warn('[TenantAuthModal] registration bonus failed', (bonusErr as Error).message);
      }

      // Referral processing is non-fatal; registration has already succeeded.
      try {
        await processReferralJoinForNewUser({
          userId: profile.id,
          fullName: profile.name,
          email: profile.email,
          phoneE164: profile.phone,
          tenantId: profile.tenantId,
          userType: role,
        });
      } catch {}

      setInfo('Registration successful! You are now logged in.');
      finishLogin(profile);
    } catch (err) {
      setError((err as Error).message || 'Registration failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  function goBackToLogin() {
    setPhase('login-password');
    setResetMode(false);
    setPassword('');
    setOtp('');
    setRole(null);
    setName('');
    setPhone('');
    setCompanyName('');
    setPosition('');
    setError('');
    setInfo('');
    setUserNotFound(false);
  }

  function handleOfferRegister() {
    setPhase('register-role');
  }

  if (!isOpen) return null;

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        {/* Close Button */}
        <button className={styles.closeBtn} onClick={onClose}>
          ✕
        </button>

        {/* === PASSWORD LOGIN PHASE === */}
        {phase === 'login-password' && (
          <div className={styles.content}>
            <h2 className={styles.title}>Sign In</h2>
            <p className={styles.subtitle}>Sign in with your email and password.</p>

            <label className={styles.label}>Email Address</label>
            <input
              type="email"
              className={styles.input}
              placeholder="name@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy}
              autoComplete="email"
            />

            <label className={styles.label}>Password</label>
            <input
              type="password"
              className={styles.input}
              placeholder="Your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !busy) void handlePasswordLogin(); }}
              disabled={busy}
              autoComplete="current-password"
            />

            {error && <div className={styles.error}>{error}</div>}
            {adminPortalUrl && (
              <div className={styles.error}>
                Superadmin accounts sign in through the admin portal at{' '}
                <a href={adminPortalUrl}>{adminPortalUrl}</a>
              </div>
            )}
            {info && <div className={styles.info}>{info}</div>}
            {userNotFound && (
              <div className={styles.warning}>
                User does not exist.{' '}
                <button className={styles.linkBtn} onClick={handleOfferRegister}>
                  Register now
                </button>
              </div>
            )}

            <button
              className={styles.primaryBtn}
              onClick={handlePasswordLogin}
              disabled={busy || !email.trim() || !password}
            >
              {busy ? 'Signing in...' : 'Sign In'}
            </button>

            <button className={styles.linkBtn} onClick={() => startCodeFlow(true)}>
              Forgot password?
            </button>
            <button className={styles.linkBtn} onClick={() => startCodeFlow(false)}>
              First time here, or no password yet? Use an email code
            </button>
          </div>
        )}

        {/* === SET PASSWORD PHASE === */}
        {phase === 'set-password' && (
          <div className={styles.content}>
            <h2 className={styles.title}>{resetMode ? 'Reset Password' : 'Create Your Password'}</h2>
            <p className={styles.subtitle}>
              Choose a password of at least 8 characters. You can use it to sign in next time.
            </p>

            <label className={styles.label}>New Password</label>
            <input
              type="password"
              className={styles.input}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              disabled={busy}
              autoComplete="new-password"
            />

            <label className={styles.label}>Confirm Password</label>
            <input
              type="password"
              className={styles.input}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !busy) void handleSetPassword(); }}
              disabled={busy}
              autoComplete="new-password"
            />

            {error && <div className={styles.error}>{error}</div>}

            <button
              className={styles.primaryBtn}
              onClick={handleSetPassword}
              disabled={busy || !newPassword || !confirmPassword}
            >
              {busy ? 'Saving...' : 'Save Password'}
            </button>
          </div>
        )}

        {/* === LOGIN EMAIL PHASE === */}
        {phase === 'login-email' && (
          <div className={styles.content}>
            <h2 className={styles.title}>{resetMode ? 'Forgot Password' : 'Sign In With a Code'}</h2>
            <p className={styles.subtitle}>
              {resetMode
                ? 'Enter your email and we will send you a code to reset your password.'
                : 'Enter your email and we will send you a one-time code.'}
            </p>

            <label className={styles.label}>Email Address</label>
            <input
              type="email"
              className={styles.input}
              placeholder="name@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !busy && email.trim()) void handleSendOtp(); }}
              disabled={busy}
              autoComplete="email"
            />

            {error && <div className={styles.error}>{error}</div>}
            {info && <div className={styles.info}>{info}</div>}

            <button
              className={styles.primaryBtn}
              onClick={handleSendOtp}
              disabled={busy || !email.trim()}
            >
              {busy ? 'Sending...' : 'Send Code'}
            </button>

            <button className={styles.secondaryBtn} onClick={goBackToLogin}>
              Back to Sign In
            </button>
          </div>
        )}

        {/* === LOGIN OTP PHASE === */}
        {phase === 'login-otp' && (
          <div className={styles.content}>
            <h2 className={styles.title}>Verify OTP</h2>
            <p className={styles.subtitle}>Enter the code sent to {normalizeEmail(email)}</p>

            <label className={styles.label}>One-Time Code</label>
            <input
              type="text"
              className={styles.input}
              placeholder="Enter code"
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 8))}
              inputMode="numeric"
              autoComplete="one-time-code"
              disabled={busy}
              maxLength={8}
            />

            {error && <div className={styles.error}>{error}</div>}
            {adminPortalUrl && (
              <div className={styles.error}>
                Superadmin accounts sign in through the admin portal at{' '}
                <a href={adminPortalUrl}>{adminPortalUrl}</a>
              </div>
            )}
            {info && <div className={styles.info}>{info}</div>}
            {userNotFound && (
              <div className={styles.warning}>
                User does not exist.{' '}
                <button className={styles.linkBtn} onClick={handleOfferRegister}>
                  Register now
                </button>
              </div>
            )}

            <button
              className={styles.primaryBtn}
              onClick={handleVerifyOtp}
              disabled={busy || otp.length < 6}
            >
              {busy ? 'Verifying...' : 'Verify'}
            </button>

            <button className={styles.secondaryBtn} onClick={goBackToLogin}>
              Back
            </button>
          </div>
        )}

        {/* === REGISTER ROLE PHASE === */}
        {phase === 'register-role' && (
          <div className={styles.content}>
            <h2 className={styles.title}>Select Your Role</h2>
            <p className={styles.subtitle}>Tell us more about yourself.</p>

            <div className={styles.roleGrid}>
              <label className={styles.roleOption}>
                <input
                  type="radio"
                  name="role"
                  value="company"
                  checked={role === 'company'}
                  onChange={(e) => setRole(e.target.value as 'company')}
                />
                <span>Company</span>
              </label>
              <label className={styles.roleOption}>
                <input
                  type="radio"
                  name="role"
                  value="professional"
                  checked={role === 'professional'}
                  onChange={(e) => setRole(e.target.value as 'professional')}
                />
                <span>{professionalLabel}</span>
              </label>
              <label className={styles.roleOption}>
                <input
                  type="radio"
                  name="role"
                  value="individual"
                  checked={role === 'individual'}
                  onChange={(e) => setRole(e.target.value as 'individual')}
                />
                <span>{individualLabel}</span>
              </label>
            </div>

            {error && <div className={styles.error}>{error}</div>}

            <button
              className={styles.primaryBtn}
              onClick={() => setPhase('register-details')}
              disabled={!role}
            >
              Continue
            </button>

            <button className={styles.secondaryBtn} onClick={goBackToLogin}>
              Back to Login
            </button>
          </div>
        )}

        {/* === REGISTER DETAILS PHASE === */}
        {phase === 'register-details' && (
          <div className={styles.content}>
            <h2 className={styles.title}>Complete Your Profile</h2>
            <p className={styles.subtitle}>A few more details and you are ready to go.</p>

            {role === 'company' && (
              <>
                <label className={styles.label}>Company Name</label>
                <input
                  type="text"
                  className={styles.input}
                  placeholder="Acme Inc."
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  disabled={busy}
                />
              </>
            )}

            <label className={styles.label}>Your Full Name</label>
            <input
              type="text"
              className={styles.input}
              placeholder="John Doe"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={busy}
            />

            <label className={styles.label}>Email Address</label>
            <input type="email" className={styles.input} value={normalizeEmail(email)} disabled readOnly />

            <label className={styles.label}>Mobile Number (optional)</label>
            <input
              type="tel"
              className={styles.input}
              placeholder="98765 43210"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              disabled={busy}
            />

            {role === 'company' && (
              <>
                <label className={styles.label}>Your Position</label>
                <input
                  type="text"
                  className={styles.input}
                  placeholder="e.g. Owner, HR Manager"
                  value={position}
                  onChange={(e) => setPosition(e.target.value)}
                  disabled={busy}
                />
              </>
            )}

            {error && <div className={styles.error}>{error}</div>}
            {info && <div className={styles.info}>{info}</div>}

            <button
              className={styles.primaryBtn}
              onClick={handleRegister}
              disabled={busy}
            >
              {busy ? 'Registering...' : 'Complete Registration'}
            </button>

            <button className={styles.secondaryBtn} onClick={() => setPhase('register-role')}>
              Back
            </button>
          </div>
        )}

        {/* === SUCCESS PHASE === */}
        {phase === 'success' && (
          <div className={styles.content}>
            <h2 className={styles.title}>Success!</h2>
            <p className={styles.subtitle}>Redirecting to your dashboard...</p>
            <div className={styles.spinner} />
          </div>
        )}
      </div>
    </div>
  );
}
