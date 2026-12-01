import { company } from '@/lib/company';

export const metadata = { title: 'Terms of Service' };

const UPDATED = '30 November 2026';

const sections: [string, string[]][] = [
  ['1. About these terms', [
    `These terms are the agreement between you and ${company.name} ("we", "us") for your use of our website and services: a naira wallet, airtime and data, electricity payments, betting account funding, bulk SMS, crypto trading and transfers, and bank withdrawals. By creating an account you agree to them and to our Privacy Policy.`,
  ]],
  ['2. Your account', [
    'You must be at least 18 and give us accurate information. You may have one account. Keep your password and your transaction PIN secret: we will never ask you for them. You are responsible for what happens under your account, so tell us immediately if you think someone else has access.',
    'We may ask for identity documents. Some services and higher limits are only available once you are verified. We can refuse, limit, suspend or close an account where we reasonably suspect fraud, misuse or a breach of these terms, or where the law requires it.',
  ]],
  ['3. Your wallet and deposits', [
    'Your wallet shows the money you have added to use on our services. You add money by card, bank transfer or USSD through our payment partner. A deposit is credited once the payment is confirmed; if confirmation is delayed it is credited as soon as it clears. Fees and limits are shown in the app and can change.',
  ]],
  ['4. Buying services', [
    'Airtime, data, electricity, betting funding and SMS are fulfilled by third-party providers. Delivery is usually quick but can take longer when a provider is slow. We never send the same order twice. If a provider confirms that an order failed, we return the full amount to your wallet. If we cannot confirm the outcome straight away, your order stays pending until we can, and we will tell you the result.',
    'Check the phone number, meter number or account before you pay. Once a provider has delivered airtime, data, a token or a funding to the details you entered, it generally cannot be reversed, even if the details were wrong. Electricity tokens are shown on your receipt: keep them safe.',
  ]],
  ['5. Bulk SMS', [
    'You are responsible for the content of your messages and for having the right to message the people you send to. You must not send spam, scams, harassment, unlawful content, or anything misleading about who you are. Sender names must be approved before use. Messages cannot be recalled once sent, and we may block a sender name or account that is misused.',
  ]],
  ['6. Betting account funding', [
    'We move money from your wallet to your own account with a betting operator. We are not a betting operator and do not run or control any betting. You must be 18 or older. Gambling can be harmful: only spend what you can afford to lose.',
  ]],
  ['7. Crypto', [
    'Crypto prices change quickly and you can lose money. A price we show you is held for a short time (about a minute); if it expires you will be shown a new one. Completed trades are final. Deposits and withdrawals of crypto are checked by our team before they are processed. Send only the right coin on the right network to the address we show you, and check withdrawal addresses carefully: crypto sent to a wrong address or network usually cannot be recovered. Nothing here is financial advice.',
  ]],
  ['8. Withdrawals to your bank', [
    'You can withdraw to a bank account in your own name, up to the limits for your verification level, after a fee shown before you confirm. A transfer is usually quick but can take longer. If a transfer fails or is reversed, the money returns to your wallet. We may hold or review a withdrawal for security or legal reasons.',
  ]],
  ['9. Referral rewards', [
    'Referral rewards follow the rules shown in the app at the time, which we may change. Rewards earned through fake accounts, self-referral or any other abuse can be withdrawn and the accounts closed.',
  ]],
  ['10. What you must not do', [
    'Do not use the service for fraud, money laundering, financing crime, or anything unlawful. Do not try to break, overload or get around our security, use another person\u2019s account or documents, or create accounts to abuse offers.',
  ]],
  ['11. Our responsibility', [
    'We work to keep the service available and accurate, but we rely on payment, network, utility, betting, SMS and exchange partners and cannot promise uninterrupted service. To the extent the law allows, we are not responsible for losses caused by third parties, by wrong details you entered, by someone using your login or PIN because it was not kept safe, or by events outside our control. Nothing in these terms limits any right you have under Nigerian law that cannot be limited.',
  ]],
  ['12. Changes and contact', [
    'We may update these terms; for significant changes we will tell you in the app or by email, and continuing to use the service means you accept them. These terms are governed by the laws of the Federal Republic of Nigeria.',
    `Questions or complaints: ${company.email ? company.email : 'see our Support page'}${company.address ? `, ${company.address}` : ''}.`,
  ]],
];

export default function TermsPage() {
  return (
    <>
      <h1>Terms of Service</h1>
      <p className="muted">Last updated {UPDATED}</p>
      {sections.map(([title, paras]) => (
        <section key={title}><h2>{title}</h2>{paras.map((p, i) => <p key={i}>{p}</p>)}</section>
      ))}
    </>
  );
}
