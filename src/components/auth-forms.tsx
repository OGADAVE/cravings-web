'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { login, register, requestPasswordReset, updatePassword, type FormState } from '@/app/(auth)/actions';

const initial: FormState = {};

function Status({ state }: { state: FormState }) {
  if (state.error) return <p className="form-error" role="alert">{state.error}</p>;
  if (state.message) return <p className="form-note" role="status">{state.message}</p>;
  return null;
}

export function LoginForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState(login, initial);
  return (
    <form action={action} className="form">
      <input type="hidden" name="next" value={next ?? ''} />
      <label className="field"><span>Email</span>
        <input className="input" name="email" type="email" autoComplete="email" required />
      </label>
      <label className="field"><span>Password</span>
        <input className="input" name="password" type="password" autoComplete="current-password" required />
      </label>
      <p className="form-foot" style={{ marginTop: '-0.25rem' }}><Link href="/forgot-password">Forgot your password?</Link></p>
      <Status state={state} />
      <button className="btn" disabled={pending}>{pending ? 'Logging in…' : 'Log in'}</button>
      <p className="form-foot">New to Cravings? <Link href="/register">Create an account</Link></p>
    </form>
  );
}

export function RegisterForm({ referral }: { referral?: string }) {
  const [state, action, pending] = useActionState(register, initial);
  return (
    <form action={action} className="form">
      <label className="field"><span>Full name</span>
        <input className="input" name="fullName" autoComplete="name" required />
      </label>
      <label className="field"><span>Email</span>
        <input className="input" name="email" type="email" autoComplete="email" required />
      </label>
      <label className="field"><span>Phone number</span>
        <input className="input" name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="0803 123 4567" required />
      </label>
      <label className="field"><span>Password</span>
        <input className="input" name="password" type="password" autoComplete="new-password" minLength={8} required />
      </label>
      <label className="field"><span>Referral code (optional)</span>
        <input className="input" name="referral" defaultValue={referral} autoCapitalize="characters" />
      </label>
      <label className="check"><input type="checkbox" name="terms" required /> <span>I agree to the <Link href="/terms" target="_blank">Terms</Link> and the <Link href="/privacy" target="_blank">Privacy Policy</Link></span></label>
      <Status state={state} />
      <button className="btn" disabled={pending}>{pending ? 'Creating account…' : 'Create account'}</button>
      <p className="form-foot">Already have an account? <Link href="/login">Log in</Link></p>
    </form>
  );
}

export function ForgotForm() {
  const [state, action, pending] = useActionState(requestPasswordReset, initial);
  return (
    <form action={action} className="form">
      <label className="field"><span>Email</span>
        <input className="input" name="email" type="email" autoComplete="email" required />
      </label>
      <Status state={state} />
      <button className="btn" disabled={pending}>{pending ? 'Sending…' : 'Send reset link'}</button>
      <p className="form-foot"><Link href="/login">Back to log in</Link></p>
    </form>
  );
}

export function ResetForm() {
  const [state, action, pending] = useActionState(updatePassword, initial);
  return (
    <form action={action} className="form">
      <label className="field"><span>New password</span>
        <input className="input" name="password" type="password" autoComplete="new-password" minLength={8} required />
      </label>
      <label className="field"><span>Confirm new password</span>
        <input className="input" name="confirm" type="password" autoComplete="new-password" minLength={8} required />
      </label>
      <Status state={state} />
      <button className="btn" disabled={pending}>{pending ? 'Saving…' : 'Set new password'}</button>
    </form>
  );
}
