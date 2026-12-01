import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { ResetForm } from '@/components/auth-forms';

export const metadata = { title: 'Choose a new password' };

export default async function ResetPasswordPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return (
    <>
      <h1>Choose a new password</h1>
      {user ? (
        <>
          <p className="lede">Pick something you have not used elsewhere. You will stay signed in here and be signed out everywhere else.</p>
          <ResetForm />
        </>
      ) : (
        <p className="banner banner-err" role="alert" style={{ marginTop: '1.5rem' }}>
          This reset link has expired or was already used. <Link href="/forgot-password">Request a new one</Link>.
        </p>
      )}
    </>
  );
}
