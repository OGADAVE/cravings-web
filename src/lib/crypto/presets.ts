/**
 * One-click starting points for the admin. Address patterns stop an admin or a customer pasting an address from the
 * wrong network; confirmations and minimums are only guidance for the person reviewing a deposit (nothing is automatic).
 */
const EVM = '^0x[a-fA-F0-9]{40}$';
const TRON = '^T[1-9A-HJ-NP-Za-km-z]{33}$';
const BTC = '^(bc1[ac-hj-np-z02-9]{11,71}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$';

export type AssetPreset = { symbol: string; name: string; decimals: number; mode: 'manual' | 'market'; ref: string };
export const ASSET_PRESETS: AssetPreset[] = [
  { symbol: 'USDT', name: 'Tether', decimals: 6, mode: 'manual', ref: '' },
  { symbol: 'BTC', name: 'Bitcoin', decimals: 8, mode: 'market', ref: 'BTCUSDT' },
  { symbol: 'ETH', name: 'Ethereum', decimals: 8, mode: 'market', ref: 'ETHUSDT' },
  { symbol: 'BNB', name: 'BNB', decimals: 8, mode: 'market', ref: 'BNBUSDT' },
  { symbol: 'TRX', name: 'Tron', decimals: 6, mode: 'market', ref: 'TRXUSDT' },
];

export type NetworkPreset = { id: string; asset: string; code: string; name: string; regex: string; confirmations: number; min: number };
export const NETWORK_PRESETS: NetworkPreset[] = [
  { id: 'USDT:TRC20', asset: 'USDT', code: 'TRC20', name: 'Tron (TRC20)', regex: TRON, confirmations: 20, min: 10 },
  { id: 'USDT:BEP20', asset: 'USDT', code: 'BEP20', name: 'BNB Smart Chain (BEP20)', regex: EVM, confirmations: 15, min: 10 },
  { id: 'USDT:ERC20', asset: 'USDT', code: 'ERC20', name: 'Ethereum (ERC20)', regex: EVM, confirmations: 12, min: 30 },
  { id: 'BTC:BTC', asset: 'BTC', code: 'BTC', name: 'Bitcoin', regex: BTC, confirmations: 3, min: 0.0002 },
  { id: 'ETH:ERC20', asset: 'ETH', code: 'ERC20', name: 'Ethereum (ERC20)', regex: EVM, confirmations: 12, min: 0.01 },
  { id: 'BNB:BEP20', asset: 'BNB', code: 'BEP20', name: 'BNB Smart Chain (BEP20)', regex: EVM, confirmations: 15, min: 0.02 },
  { id: 'TRX:TRC20', asset: 'TRX', code: 'TRC20', name: 'Tron (TRC20)', regex: TRON, confirmations: 20, min: 50 },
];
