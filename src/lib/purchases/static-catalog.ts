/** Canonical names for what customers can pay. Adapters map these to each provider's own identifiers. */
export const DISCOS = [
  { code: 'aedc', name: 'Abuja (AEDC)' },
  { code: 'abedc', name: 'Aba (ABEDC)' },
  { code: 'bedc', name: 'Benin (BEDC)' },
  { code: 'eedc', name: 'Enugu (EEDC)' },
  { code: 'ekedc', name: 'Eko (EKEDC)' },
  { code: 'ibedc', name: 'Ibadan (IBEDC)' },
  { code: 'ikedc', name: 'Ikeja (IKEDC)' },
  { code: 'jed', name: 'Jos (JED)' },
  { code: 'kaedco', name: 'Kaduna (KAEDCO)' },
  { code: 'kedco', name: 'Kano (KEDCO)' },
  { code: 'phed', name: 'Port Harcourt (PHED)' },
  { code: 'yedc', name: 'Yola (YEDC)' },
] as const;

export const METER_TYPES = ['prepaid', 'postpaid'] as const;
export type MeterType = (typeof METER_TYPES)[number];

export const BETTING_OPERATORS = [
  { code: '1xbet', name: '1xBet' }, { code: 'bangbet', name: 'BangBet' }, { code: 'bet9ja', name: 'Bet9ja' },
  { code: 'betking', name: 'BetKing' }, { code: 'betland', name: 'Betland' }, { code: 'betlion', name: 'BetLion' },
  { code: 'betway', name: 'Betway' }, { code: 'cloudbet', name: 'Cloudbet' }, { code: 'livescorebet', name: 'LiveScore Bet' },
  { code: 'merrybet', name: 'Merrybet' }, { code: 'naijabet', name: 'NaijaBet' }, { code: 'nairabet', name: 'NairaBet' },
  { code: 'sportybet', name: 'SportyBet' }, { code: 'supabet', name: 'Supabet' },
] as const;

export const discoName = (code: string) => DISCOS.find((d) => d.code === code)?.name ?? code;
export const operatorName = (code: string) => BETTING_OPERATORS.find((o) => o.code === code)?.name ?? code;

/** VTpass serviceIDs for each DisCo. */
export const VTPASS_DISCO: Record<string, string> = {
  aedc: 'abuja-electric', abedc: 'aba-electric', bedc: 'benin-electric', eedc: 'enugu-electric',
  ekedc: 'eko-electric', ibedc: 'ibadan-electric', ikedc: 'ikeja-electric', jed: 'jos-electric',
  kaedco: 'kaduna-electric', kedco: 'kano-electric', phed: 'portharcourt-electric', yedc: 'yola-electric',
};
