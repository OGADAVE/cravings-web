import { company } from '@/lib/company';

export const metadata = { title: 'Support' };

const faqs: [string, string][] = [
  ['I was charged but did not get what I paid for.', 'Check Transactions: the status tells you if the order is still being confirmed. Orders that are still pending are being checked with the provider and are never sent twice. If a provider confirms an order failed, the full amount returns to your wallet automatically. If it has been more than an hour and you have not heard the result, contact us with the reference from your receipt.'],
  ['My deposit has not shown up.', 'Deposits are credited as soon as the payment is confirmed, which is usually instant. If your bank debited you but your wallet is not credited after a few minutes, contact us with your payment reference.'],
  ['How long do bank withdrawals take?', 'Usually a few minutes. Occasionally banks are slower. If a transfer fails, the money returns to your wallet automatically.'],
  ['I entered the wrong number, meter or account.', 'Once a provider has delivered to the details you entered it generally cannot be reversed. Contact us straight away and we will try, but we cannot promise.'],
  ['I forgot my password or PIN.', 'Use "Forgot your password?" on the log-in page. For your PIN, go to Security in your account and set a new one with your password.'],
  ['How do I raise my limits?', 'Verify your identity under Profile → Verification. Higher tiers have higher daily limits.'],
];

export default function SupportPage() {
  return (
    <>
      <h1>Support</h1>
      <section className="panel-soft" style={{ marginTop: '1.25rem', display: 'grid', gap: '0.5rem' }}>
        <h2 style={{ margin: 0 }}>Contact us</h2>
        {company.email || company.whatsapp ? (
          <>
            {company.email && <p>Email: <a href={`mailto:${company.email}`}>{company.email}</a></p>}
            {company.whatsapp && <p>WhatsApp: <a href={`https://wa.me/${company.whatsapp}`} target="_blank" rel="noopener noreferrer">+{company.whatsapp}</a></p>}
          </>
        ) : <p className="muted">Our support contact details will be shown here soon.</p>}
        <p className="muted">Please include your transaction reference (on your receipt). Never send us your password or PIN: we will never ask for them.</p>
      </section>
      <h2>Common questions</h2>
      {faqs.map(([q, a]) => (
        <details key={q} className="faq"><summary>{q}</summary><p>{a}</p></details>
      ))}
    </>
  );
}
