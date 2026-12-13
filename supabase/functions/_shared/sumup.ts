import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'

/** SumUp rejects online payments below this amount on production accounts. */
export const MIN_ONLINE_PAYMENT_CENTS = 100

/**
 * Fetches a checkout from SumUp and applies its status to the matching order.
 * Redirects and webhook payloads are never trusted; only this server-side lookup is.
 */
export async function syncSumupCheckout(admin: SupabaseClient, checkoutId: string): Promise<void> {
  const sumupApiKey = Deno.env.get('SUMUP_API_KEY')
  const merchantCode = Deno.env.get('SUMUP_MERCHANT_CODE')
  if (!sumupApiKey || !merchantCode) throw new Error('Payment service is not configured.')

  const response = await fetch(`https://api.sumup.com/v0.1/checkouts/${encodeURIComponent(checkoutId)}`, {
    headers: { Authorization: `Bearer ${sumupApiKey}` },
  })
  if (!response.ok) throw new Error('Could not verify SumUp checkout.')

  const checkout = await response.json()
  if (checkout.id !== checkoutId || checkout.merchant_code !== merchantCode || checkout.currency !== 'EUR') {
    throw new Error('Checkout verification failed.')
  }

  const status = String(checkout.status || '').toUpperCase()
  if (!['PAID', 'FAILED', 'EXPIRED'].includes(status)) return

  const transactionId = checkout.transaction_id || checkout.transactions?.[0]?.id || ''
  const amountCents = Math.round(Number(checkout.amount) * 100)
  if (!Number.isSafeInteger(amountCents) || amountCents < 0) throw new Error('Invalid checkout amount.')

  const { error } = await admin.rpc('reconcile_sumup_payment', {
    checkout_id: checkoutId,
    remote_status: status,
    transaction_id: transactionId,
    paid_amount_cents: amountCents,
  })
  if (error) throw new Error(error.message)
}
