import { RegisterForm } from '@/components/auth-forms';

export const metadata = { title: 'Create account' };

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const { ref } = await searchParams;
  return (
    <>
      <h1>Create your account</h1>
      <p className="lede">One naira wallet for airtime, data, bills and crypto.</p>
      <RegisterForm referral={ref} />
    </>
  );
}
