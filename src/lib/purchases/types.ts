export type Network = 'mtn' | 'glo' | 'airtel' | '9mobile';
export type PurchaseService = 'airtime' | 'data' | 'electricity' | 'betting' | 'bulk_sms';
/** A provider's code, as stored in the providers table. New providers do not need a change here. */
export type ProviderCode = string;

export const NETWORKS: Network[] = ['mtn', 'glo', 'airtel', '9mobile'];
export const PURCHASE_SERVICES: PurchaseService[] = ['airtime', 'data', 'electricity', 'betting', 'bulk_sms'];

/**
 * What a provider told us about a submitted purchase. The orchestrator's money rules hang on these:
 *  - success    delivered / accepted. Keep the debit.
 *  - failed     the provider CONFIRMED nothing was delivered. Only now may we refund or reroute.
 *  - processing accepted but not final. Wait. Never reroute.
 *  - unknown    no usable answer (timeout, dropped connection, 5xx, unreadable body, unrecognised code).
 *               Treated like processing: verify by querying, never reroute.
 * When in doubt an adapter must say `unknown`, never `failed`.
 * `details` carries delivery data (electricity token and units); it is stored on the order, never logged.
 */
export type SubmitOutcome =
  | { outcome: 'success'; providerReference?: string; details?: Record<string, unknown>; raw?: unknown }
  | { outcome: 'processing'; providerReference?: string; raw?: unknown }
  | { outcome: 'unknown'; reason: string; providerReference?: string; raw?: unknown }
  | {
      outcome: 'failed';
      reason: string;
      /** false = the customer's input is the problem (bad meter, bad sender); another provider would fail too. */
      retryElsewhere: boolean;
      /** true = the provider itself is unhealthy (credentials, merchant funds, outage): counts toward its circuit breaker. */
      providerFault: boolean;
      raw?: unknown;
    };

export type QueryOutcome =
  | { state: 'success'; providerReference?: string; details?: Record<string, unknown>; raw?: unknown }
  | { state: 'failed'; reason: string; raw?: unknown }
  | { state: 'processing'; providerReference?: string; raw?: unknown }
  /** The provider positively says it has no record of this request (never received it). */
  | { state: 'not_found'; raw?: unknown }
  /** This provider has no way to look the attempt up (e.g. we never got its reference). */
  | { state: 'cannot_verify' }
  /** The lookup itself failed (network/rate limit). Try again later. */
  | { state: 'error'; reason: string };

export type SubmitRequest = {
  service: PurchaseService;
  /** network slug, DisCo code, betting operator code, or 'any' */
  network: string;
  /** electricity meter type */
  variant?: string;
  /** recipient phone (airtime/data) or contact phone (electricity) */
  phone: string;
  /** meter number or betting account id */
  account?: string;
  customerName?: string;
  /** face value sent to the provider (airtime, electricity, betting) */
  amount?: number;
  productCode: string;
  requestRef: string;
  sms?: { senderId: string; message: string; recipients: string[]; unicode: boolean };
};

export type AttemptRef = {
  requestRef: string;
  providerReference?: string | null;
  /** prepaid electricity: a 'delivered' answer without a token is not final, keep checking */
  expectToken?: boolean;
};

export type VerifyRequest = { service: 'electricity' | 'betting'; network: string; variant?: string; account: string; productCode: string };
export type VerifyOutcome =
  | { state: 'valid'; customerName: string; address?: string; minAmount?: number }
  | { state: 'invalid'; reason: string }
  | { state: 'unavailable'; reason: string };

export interface PurchaseAdapter {
  code: ProviderCode;
  /** Name shown in the admin dashboard. */
  label: string;
  /** Which services this provider's API can fulfil. The admin can only attach it to these. */
  supports: PurchaseService[];
  /** True when the credentials this adapter needs are present in the environment. */
  isConfigured(): boolean;
  /** Account balance, when the provider's API reports one. Absent when it does not. */
  getBalance?(): Promise<{ amount: number; currency: string } | null>;
  /** True if the provider can report sender-name approvals (bulk SMS). */
  senderIdSync?: boolean;
  /** Unique reference for one attempt, in the format this provider expects. */
  newRequestRef(): string;
  submit(req: SubmitRequest): Promise<SubmitOutcome>;
  query(att: AttemptRef): Promise<QueryOutcome>;
  fetchCatalog(): Promise<CatalogItem[]>;
  /** Free pre-payment lookup of a meter or betting account. Absent when the provider has none. */
  verify?(req: VerifyRequest): Promise<VerifyOutcome>;
}

export type CatalogItem = {
  service: PurchaseService;
  network: string;
  variant?: string;
  productCode: string;
  name: string;
  costPrice?: number;          // data, bulk_sms (per segment)
  discountPercent?: number;    // airtime, electricity, betting (only set when the provider reports it)
  planType?: string;
  sizeMb?: number;
  validityDays?: number;
  raw?: unknown;
};
