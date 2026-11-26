import { LoginForm } from '@/components/auth-forms';

export const metadata = { title: 'Log in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <>
      <h1>Welcome back</h1>
      <p className="lede">Log in to your wallet and services.</p>
      <LoginForm next={next} />
    </>
  );
}
