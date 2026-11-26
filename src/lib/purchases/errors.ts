export class ServiceUnavailableError extends Error {
  constructor(message = 'This service is temporarily unavailable.') { super(message); this.name = 'ServiceUnavailableError'; }
}
export class InsufficientBalanceError extends Error {
  constructor(message = 'Your wallet balance is too low for this purchase.') { super(message); this.name = 'InsufficientBalanceError'; }
}
export class PurchaseValidationError extends Error {
  constructor(message: string) { super(message); this.name = 'PurchaseValidationError'; }
}
