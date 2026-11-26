import Image from 'next/image';
import Link from 'next/link';

export function Logo({ height = 28, href = '/' }: { height?: number; href?: string }) {
  // logo.png is 885x263 after cropping (ratio 3.37)
  return (
    <Link href={href} aria-label="Cravings home" className="logo">
      <Image src="/logo.png" alt="Cravings" width={Math.round(height * 3.37)} height={height} priority />
    </Link>
  );
}
