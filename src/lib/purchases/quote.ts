import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { normalizeNigerianPhone } from '@/lib/format';
import { PurchaseValidationError } from './errors';
import { loadService, type ServiceRow } from './routing';
import { smsSegments, MAX_SMS_RECIPIENTS } from './sms-text';
import { BETTING_OPERATORS, DISCOS, METER_TYPES } from './static-catalog';
import { readVerified } from './validation';
import type { Network, PurchaseService } from './types';

export type PurchaseInput =
  | { service: 'airtime'; network: Network; phone: string; amount: number }
  | { service: 'data'; network: Network; phone: string; planId: string }
  | { service: 'electricity'; disco: string; meterType: string; meterNumber: string; amount: number; phone: string; verification: string }
  | { service: 'betting'; operator: string; accountId: string; amount: number; verification: string; ageConfirmed: boolean }
  | { service: 'bulk_sms'; senderId: string; message: string; recipients: string[] };

/** Everything the orchestrator needs to price, route, debit and send one order. */
export type Quote = {
  service: PurchaseService;
  scope: string;                 // routing scope: network | disco | operator | 'any'
  variant: string;
  price: number;                 // total charged to the customer
  faceAmount: number;            // value delivered by the provider
  units?: number;                // SMS segments x recipients
  recipient: string;             // what the order list shows
  dataPlanId: string | null;
  details: Record<string, unknown>;
};

const fee = (svc: ServiceRow, amount: number) =>
  Math.round((svc.margin_type === 'flat' ? Number(svc.margin_value) : (amount * Number(svc.margin_value)) / 100) * 100) / 100;

function checkAmount(svc: ServiceRow, amount: number, label: string, floor: number, ceil: number) {
  const min = Number(svc.min_amount ?? floor);
  const max = Number(svc.max_amount ?? ceil);
  if (!Number.isFinite(amount) || amount < min || amount > max) {
    throw new PurchaseValidationError(`Enter a ${label} amount between ₦${min.toLocaleString()} and ₦${max.toLocaleString()}.`);
  }
}

export async function buildQuote(userId: string, input: PurchaseInput): Promise<Quote> {
  const d = createAdminClient();
  const svc = await loadService(input.service);

  switch (input.service) {
    case 'airtime': {
      if (!Number.isInteger(input.amount)) throw new PurchaseValidationError('Enter a whole amount.');
      checkAmount(svc, input.amount, 'airtime', 50, 50_000);
      return { service: 'airtime', scope: input.network, variant: '', price: input.amount, faceAmount: input.amount, recipient: input.phone, dataPlanId: null, details: {} };
    }
    case 'data': {
      const { data: plan } = await d.from('data_plans').select('id, network, name, selling_price, is_active').eq('id', input.planId).maybeSingle();
      if (!plan || !plan.is_active || plan.network !== input.network) throw new PurchaseValidationError('That data plan is not available.');
      return { service: 'data', scope: input.network, variant: '', price: Number(plan.selling_price), faceAmount: Number(plan.selling_price), recipient: input.phone, dataPlanId: plan.id, details: { plan: plan.name } };
    }
    case 'electricity': {
      if (!DISCOS.some((x) => x.code === input.disco) || !(METER_TYPES as readonly string[]).includes(input.meterType)) throw new PurchaseValidationError('Choose your electricity company and meter type.');
      const v = readVerified(input.verification);
      if (!v || v.userId !== userId || v.service !== 'electricity' || v.scope !== input.disco || v.variant !== input.meterType || v.account !== input.meterNumber) {
        throw new PurchaseValidationError('Please verify your meter again before paying.');
      }
      checkAmount(svc, input.amount, 'electricity', 500, 200_000);
      if (v.minAmount && input.amount < v.minAmount) throw new PurchaseValidationError(`This meter needs at least ₦${v.minAmount.toLocaleString()}.`);
      const f = fee(svc, input.amount);
      return {
        service: 'electricity', scope: input.disco, variant: input.meterType, price: input.amount + f, faceAmount: input.amount,
        recipient: input.meterNumber, dataPlanId: null,
        details: { disco: input.disco, meter_type: input.meterType, meter_number: input.meterNumber, customer_name: v.customerName, address: v.address, face_amount: input.amount, fee: f, contact_phone: input.phone },
      };
    }
    case 'betting': {
      if (!BETTING_OPERATORS.some((x) => x.code === input.operator)) throw new PurchaseValidationError('Choose a betting platform.');
      if (!input.ageConfirmed) throw new PurchaseValidationError('You must confirm you are 18 or older.');
      const v = readVerified(input.verification);
      if (!v || v.userId !== userId || v.service !== 'betting' || v.scope !== input.operator || v.account !== input.accountId) {
        throw new PurchaseValidationError('Please verify the betting account again before paying.');
      }
      checkAmount(svc, input.amount, 'funding', 100, 100_000);
      const f = fee(svc, input.amount);
      return {
        service: 'betting', scope: input.operator, variant: '', price: input.amount + f, faceAmount: input.amount,
        recipient: input.accountId, dataPlanId: null,
        details: { operator: input.operator, account_id: input.accountId, customer_name: v.customerName, face_amount: input.amount, fee: f, age_confirmed: true },
      };
    }
    case 'bulk_sms': {
      const message = input.message.trim();
      if (!message) throw new PurchaseValidationError('Write a message.');
      if (message.length > 1000) throw new PurchaseValidationError('Messages are limited to 1,000 characters.');
      const recipients = [...new Set(input.recipients.map((r) => normalizeNigerianPhone(r)).filter((x): x is string => Boolean(x)))];
      if (recipients.length === 0) throw new PurchaseValidationError('Add at least one valid Nigerian phone number.');
      if (recipients.length > MAX_SMS_RECIPIENTS) throw new PurchaseValidationError(`You can send to ${MAX_SMS_RECIPIENTS} numbers at a time.`);

      const defaultSender = process.env.SMS_DEFAULT_SENDER;
      if (input.senderId !== defaultSender) {
        const { data: sender } = await d.from('sms_sender_ids').select('status').eq('user_id', userId).eq('sender_id', input.senderId).maybeSingle();
        if (sender?.status !== 'approved') throw new PurchaseValidationError('That sender name is not approved yet.');
      }
      if (!svc.unit_price || Number(svc.unit_price) <= 0) throw new PurchaseValidationError('Bulk SMS pricing is not set up yet.');
      const seg = smsSegments(message);
      const units = seg.segments * recipients.length;
      return {
        service: 'bulk_sms', scope: 'any', variant: '', price: Math.round(units * Number(svc.unit_price) * 100) / 100, faceAmount: 0, units,
        recipient: `${recipients.length} recipient${recipients.length === 1 ? '' : 's'}`, dataPlanId: null,
        details: { sender_id: input.senderId, message, recipients, segments: seg.segments, unicode: seg.unicode, units, unit_price: Number(svc.unit_price) },
      };
    }
  }
}

