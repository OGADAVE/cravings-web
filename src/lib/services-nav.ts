import type { IconName } from '@/components/icons';

export const SERVICE_LINKS: { code: string; label: string; href: string; icon: IconName; text: string }[] = [
  { code: 'airtime', label: 'Airtime', href: '/dashboard/airtime', icon: 'phone', text: 'Top up any network' },
  { code: 'data', label: 'Data', href: '/dashboard/data', icon: 'wifi', text: 'Bundles for every network' },
  { code: 'electricity', label: 'Electricity', href: '/dashboard/electricity', icon: 'bolt', text: 'Pay your meter and get your token' },
  { code: 'betting', label: 'Bet funding', href: '/dashboard/betting', icon: 'trophy', text: 'Fund your betting account' },
  { code: 'bulk_sms', label: 'Bulk SMS', href: '/dashboard/sms', icon: 'message', text: 'Message many people at once' },
  { code: 'crypto', label: 'Crypto', href: '/dashboard/crypto', icon: 'coin', text: 'Buy, sell, deposit and withdraw' },
];
