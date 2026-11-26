import type { Metadata, Viewport } from 'next';
import { Sora, DM_Sans } from 'next/font/google';
import './globals.css';

const heading = Sora({ subsets: ['latin'], variable: '--font-heading', weight: ['500', '600', '700'] });
const body = DM_Sans({ subsets: ['latin'], variable: '--font-body' });

export const metadata: Metadata = {
  title: { default: 'Cravings', template: '%s · Cravings' },
  description: 'Your digital lifestyle unlocked. Airtime, data, bills and crypto from one naira wallet.',
};

export const viewport: Viewport = { themeColor: '#0D0D0D', colorScheme: 'dark' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${heading.variable} ${body.variable}`}>
      <body>{children}</body>
    </html>
  );
}
