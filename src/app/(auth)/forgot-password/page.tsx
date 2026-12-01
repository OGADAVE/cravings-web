import { ForgotForm } from '@/components/auth-forms';

export const metadata = { title: 'Forgot password' };

export default function ForgotPasswordPage() {
  return (
    <>
      <h1>Reset your password</h1>
      <p className="lede">Enter your email and we will send you a link to choose a new password.</p>
      <ForgotForm />
    </>
  );
}
