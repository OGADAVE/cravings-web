import { LoginForm } from '@/components/auth-forms';

export const metadata = { title: 'Log in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  return (
    <>
      <h1>Welcome back</h1>
      <p className="lede">Log in to your wallet and services.</p>
      {error === 'link' && <p className="banner banner-err" role="alert" style={{ marginTop: '1rem' }}>That link has expired or was already used. Request a new one from Forgot your password.</p>}
      <LoginForm next={next} />
    </>
  );
}
