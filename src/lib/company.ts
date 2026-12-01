/** Public details shown on the Terms, Privacy and Support pages. Set these in the environment. */
export const company = {
  name: process.env.NEXT_PUBLIC_COMPANY_NAME || 'Cravings',
  email: process.env.NEXT_PUBLIC_SUPPORT_EMAIL || '',
  whatsapp: (process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP || '').replace(/[^\d]/g, ''),
  address: process.env.NEXT_PUBLIC_COMPANY_ADDRESS || '',
};
