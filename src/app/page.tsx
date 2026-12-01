import Image from 'next/image';
import Link from 'next/link';
import { Logo } from '@/components/logo';
import { LegalLinks } from '@/components/legal-links';

const offers = [
  ['Airtime and data', 'Top up any network in seconds, for yourself or anyone you choose.'],
  ['Bulk SMS', 'Send one message to hundreds of numbers under your own sender name.'],
  ['Electricity and betting', 'Pay your meter or fund your betting account without leaving your wallet.'],
  ['Crypto', 'Buy and sell with naira, at a rate you see before you confirm.'],
];

const steps = [
  ['Create your account', 'Sign up with your email and phone number.'],
  ['Fund your wallet', 'Add naira by card, bank transfer or USSD.'],
  ['Pay for anything', 'Spend straight from your balance. Every order shows its status.'],
];

export default function Home() {
  return (
    <>
      <header className="topbar">
        <Logo height={38} />
        <nav className="topbar-nav" aria-label="Account">
          <Link href="/login">Log in</Link>
          <Link href="/register" className="btn btn-sm">Create account</Link>
        </nav>
      </header>

      <main>
        <section className="hero">
          <Image className="hero-mark" src="/logo-mark.png" alt="" width={480} height={482} priority />
          <div className="hero-copy">
            <h1>Your digital lifestyle, unlocked.</h1>
            <p className="lede">
              Fund one naira wallet and use it for airtime, data, bulk SMS, electricity, betting and crypto.
            </p>
            <div className="hero-actions">
              <Link href="/register" className="btn">Create account</Link>
              <Link href="/login" className="btn-ghost">Log in</Link>
            </div>
          </div>
        </section>

        <section className="band" aria-labelledby="what">
          <h2 id="what">What you can do</h2>
          <ul className="offers">
            {offers.map(([title, text]) => (
              <li key={title}><h3>{title}</h3><p>{text}</p></li>
            ))}
          </ul>
        </section>

        <section className="band" aria-labelledby="how">
          <h2 id="how">How it works</h2>
          <ol className="steps">
            {steps.map(([title, text], i) => (
              <li key={title}>
                <span className="steps-n" aria-hidden="true">{i + 1}</span>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="cta">
          <h2>Ready when you are.</h2>
          <Link href="/register" className="btn">Create your account</Link>
        </section>
      </main>

      <footer className="foot">
        <Logo height={24} />
        <p>© {new Date().getFullYear()} Cravings</p>
        <LegalLinks />
      </footer>
    </>
  );
}
