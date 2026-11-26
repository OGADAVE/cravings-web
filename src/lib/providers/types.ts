export type ServiceCode = 'airtime' | 'data' | 'bulk_sms' | 'electricity' | 'betting' | 'crypto';

// Airtime and data are implemented in src/lib/purchases (multi-provider routing).
// The interfaces below are the starting point for the remaining services.

export type ProviderResult = {
  status: 'success' | 'pending' | 'failed';
  providerReference?: string;
  failureReason?: string;
  raw?: unknown;
};

export interface BulkSmsProvider {
  registerSenderId(senderId: string): Promise<ProviderResult>;
  send(i: { senderId: string; message: string; recipients: string[]; reference: string }): Promise<ProviderResult>;
}

export interface ElectricityProvider {
  validateMeter(i: { disco: string; meterNumber: string; meterType: 'prepaid' | 'postpaid' }): Promise<{ customerName: string; address?: string }>;
  purchase(i: { disco: string; meterNumber: string; meterType: 'prepaid' | 'postpaid'; amount: number; phone: string; reference: string }): Promise<ProviderResult & { token?: string; units?: string }>;
}

export interface BettingProvider {
  validateCustomer(i: { operator: string; customerId: string }): Promise<{ customerName: string }>;
  fund(i: { operator: string; customerId: string; amount: number; reference: string }): Promise<ProviderResult>;
}

export interface CryptoProvider {
  getQuote(i: { asset: string; network?: string; side: 'buy' | 'sell'; amount: number }): Promise<{ rate: number; expiresAt: string }>;
  placeOrder(i: { asset: string; network?: string; side: 'buy' | 'sell'; amountCrypto: number; reference: string }): Promise<ProviderResult>;
}

