export class CryptoError extends Error {
  constructor(message: string, public status = 400) { super(message); this.name = 'CryptoError'; }
}
