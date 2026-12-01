import { company } from '@/lib/company';

export const metadata = { title: 'Privacy Policy' };

const UPDATED = '30 November 2026';

const sections: [string, string[]][] = [
  ['1. Who we are', [`${company.name} is responsible for the personal information described here. ${company.email ? `You can reach us at ${company.email}.` : 'You can reach us through our Support page.'}${company.address ? ` Our address: ${company.address}.` : ''}`]],
  ['2. What we collect', [
    'Account details: your name, email address, phone number and password (stored securely, never in readable form). Your transaction PIN is stored only as a one-way scrambled value.',
    'Transactions: deposits, purchases, trades, transfers, withdrawals, referrals, the bank account details you give us for withdrawals, and the meter numbers, phone numbers and betting account IDs you pay.',
    'Identity verification: photos or scans of your ID, a selfie and proof of address, if you choose to verify.',
    'Technical data needed to keep the service safe: your approximate network location (IP address) for limiting abuse, and the cookies needed to keep you logged in. We do not use advertising trackers.',
  ]],
  ['3. Why we use it', [
    'To run your account and carry out what you ask for; to confirm who you are and meet legal and anti-fraud obligations; to protect you and us from fraud and misuse; to contact you about your orders and account; and to improve the service. We do not sell your personal information.',
  ]],
  ['4. Who we share it with', [
    'Only with those who help us deliver the service, and only what they need: our hosting and database providers; our payment partner (for deposits and bank transfers); the airtime, data, electricity, betting and SMS providers that fulfil your orders (for example the phone number or meter number you entered); and, where the law requires, regulators, courts or law enforcement.',
  ]],
  ['5. Identity documents', [
    'Documents you upload are kept in private storage that is not publicly reachable. Only authorised staff can open them, through short-lived links, and every viewing is recorded. We keep them as long as needed for verification and to meet legal record-keeping requirements.',
  ]],
  ['6. How long we keep information', [
    'We keep account and transaction records for as long as your account is open and afterwards for the period the law requires for financial records. When we no longer need information we delete or anonymise it.',
  ]],
  ['7. Security', [
    'We protect your information with encryption in transit, restricted staff access, a transaction PIN, limits on repeated login attempts and activity logging. No system is perfectly secure, so please use a strong, unique password and keep your PIN private.',
  ]],
  ['8. Your rights', [
    'Under the Nigeria Data Protection Act 2023 you can ask to see the information we hold about you, have it corrected, object to certain uses, withdraw consent where we rely on it, and in some cases ask us to delete it. Some records must be kept by law, and we will tell you if that limits a request. You can also complain to the Nigeria Data Protection Commission. To use any of these rights, contact us.',
  ]],
  ['9. Children', ['Our service is for people aged 18 and over. We do not knowingly collect information from children.']],
  ['10. Changes', ['We may update this policy and will show the date above. For important changes we will notify you in the app or by email.']],
];

export default function PrivacyPage() {
  return (
    <>
      <h1>Privacy Policy</h1>
      <p className="muted">Last updated {UPDATED}</p>
      {sections.map(([title, paras]) => (
        <section key={title}><h2>{title}</h2>{paras.map((p, i) => <p key={i}>{p}</p>)}</section>
      ))}
    </>
  );
}
