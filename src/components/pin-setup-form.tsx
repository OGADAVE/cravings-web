'use client';

import { useActionState } from 'react';
import { setTransactionPin, type PinFormState } from '@/app/dashboard/security/actions';

const initial: PinFormState = {};

export function PinSetupForm({ hasPin }: { hasPin: boolean }) {
  const [state, action, pending] = useActionState(setTransactionPin, initial);
  return (
    <form action={action} className="form fund">
      <label className="field"><span>Your account password</span>
        <input className="input" type="password" name="password" autoComplete="current-password" required />
      </label>
      <label className="field"><span>{hasPin ? 'New PIN (4 digits)' : 'Choose a PIN (4 digits)'}</span>
        <input className="input" type="password" name="pin" inputMode="numeric" pattern="\d{4}" maxLength={4} autoComplete="off" required />
      </label>
      <label className="field"><span>Confirm PIN</span>
        <input className="input" type="password" name="confirm" inputMode="numeric" pattern="\d{4}" maxLength={4} autoComplete="off" required />
      </label>
      {state.error && <p className="form-error" role="alert">{state.error}</p>}
      {state.message && <p className="form-note" role="status">{state.message}</p>}
      <button className="btn" disabled={pending}>{pending ? 'Saving…' : hasPin ? 'Change PIN' : 'Set PIN'}</button>
    </form>
  );
}
