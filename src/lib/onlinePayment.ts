/** SumUp rejects online payments below this amount on production accounts. */
export const MIN_ONLINE_PAYMENT_CENTS = 100

/**
 * "standard" adds the webhook and expiry fields, "minimal" sends only the fields
 * from SumUp's Hosted Checkout example.
 */
export type HostedCheckoutMode = 'standard' | 'minimal'

const TEST_MODE_KEY = 'sunnah-cafe-sumup-test'
const TEST_PARAM_VALUES: Record<string, HostedCheckoutMode | null> = {
  hosted: 'standard',
  minimal: 'minimal',
  off: null,
}

/**
 * Lets a tester opt one browser into SumUp Hosted Checkout with ?sumup=hosted,
 * ?sumup=minimal or ?sumup=off while customers keep using the payment link.
 */
export function rememberHostedCheckoutTest(search: string): void {
  const value = new URLSearchParams(search).get('sumup')
  if (value === null || !(value in TEST_PARAM_VALUES)) return
  const mode = TEST_PARAM_VALUES[value]
  if (mode) localStorage.setItem(TEST_MODE_KEY, mode)
  else localStorage.removeItem(TEST_MODE_KEY)
}

export function isHostedCheckoutTest(): boolean {
  return localStorage.getItem(TEST_MODE_KEY) !== null
}

export function getHostedCheckoutMode(): HostedCheckoutMode | null {
  const testMode = localStorage.getItem(TEST_MODE_KEY)
  if (testMode === 'standard' || testMode === 'minimal') return testMode
  return import.meta.env.VITE_SUMUP_HOSTED_CHECKOUT === 'true' ? 'standard' : null
}
