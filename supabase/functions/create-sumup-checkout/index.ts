import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { corsHeaders, jsonResponse } from '../_shared/cors.ts'
import { MIN_ONLINE_PAYMENT_CENTS } from '../_shared/sumup.ts'

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function getSumupErrorMessage(checkout: unknown): string {
  if (!checkout || typeof checkout !== 'object') return 'SumUp checkout creation failed.'
  const result = checkout as {
    detail?: unknown
    title?: unknown
    message?: unknown
    error_message?: unknown
    error?: { message?: unknown } | null
    errors?: Array<{ message?: unknown; error_message?: unknown; error_code?: unknown }>
  }
  if (typeof result.detail === 'string') return result.detail
  if (typeof result.message === 'string') return result.message
  if (typeof result.title === 'string') return result.title
  if (typeof result.error_message === 'string') return result.error_message
  if (typeof result.error?.message === 'string') return result.error.message
  const firstError = result.errors?.[0]
  if (typeof firstError?.message === 'string') return firstError.message
  if (typeof firstError?.error_message === 'string') return firstError.error_message
  if (typeof firstError?.error_code === 'string') return `SumUp rejected the checkout: ${firstError.error_code}`
  return 'SumUp checkout creation failed.'
}

// SumUp documents date-times as "2030-12-31T23:59:59Z"; Postgres returns microseconds and "+00:00".
function toSumupTimestamp(value: string): string {
  return new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405)

  try {
    const { orderId, statusToken, minimal } = await request.json()
    if (typeof orderId !== 'string' || typeof statusToken !== 'string' || statusToken.length < 64) {
      return jsonResponse({ error: 'Order not found.' }, 404)
    }
    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    const sumupApiKey = Deno.env.get('SUMUP_API_KEY')
    const merchantCode = Deno.env.get('SUMUP_MERCHANT_CODE')
    const publicSiteUrl = Deno.env.get('PUBLIC_SITE_URL')
    if (!supabaseUrl || !serviceRoleKey || !sumupApiKey || !merchantCode || !publicSiteUrl) throw new Error('Payment service is not configured.')

    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: order, error: orderError } = await admin
      .from('orders')
      .select('id, ticket_number, total_cents, expires_at, payment_method, payment_status, status')
      .eq('id', orderId)
      .eq('status_token_hash', await sha256(statusToken))
      .maybeSingle()
    // A declined or expired attempt may be retried while the order still waits for payment.
    if (orderError || !order || order.payment_method !== 'sumup_online' || order.status !== 'awaiting_payment' || !['pending', 'failed'].includes(order.payment_status)) {
      return jsonResponse({ error: 'Payment is not available for this order.' }, 409)
    }
    if (order.total_cents < MIN_ONLINE_PAYMENT_CENTS) {
      return jsonResponse({ error: 'Online payment requires at least 1.00 EUR.' }, 409)
    }
    if (order.expires_at && new Date(order.expires_at).getTime() <= Date.now()) {
      return jsonResponse({ error: 'Payment window has expired.' }, 409)
    }

    // SumUp allows at most 64 characters here; the old two-UUID reference was 80.
    const checkoutReference = `sunnah-${crypto.randomUUID()}`
    const { data: attempt, error: attemptError } = await admin
      .from('payment_attempts')
      .insert({ order_id: order.id, checkout_reference: checkoutReference, amount_cents: order.total_cents })
      .select('id')
      .single()
    if (attemptError || !attempt) throw new Error(attemptError?.message || 'Could not create payment attempt.')

    // The order token stays in the customer's sessionStorage, so it is kept out of SumUp URLs.
    const checkoutRequest: Record<string, unknown> = {
      checkout_reference: checkoutReference,
      amount: order.total_cents / 100,
      currency: 'EUR',
      merchant_code: merchantCode,
      description: `Sunnah Cafe #${String(order.ticket_number).padStart(2, '0')}`,
      redirect_url: `${publicSiteUrl.replace(/\/$/, '')}/order/${order.id}`,
      hosted_checkout: { enabled: true },
    }
    // "minimal" matches SumUp's Hosted Checkout example exactly; get-order-status then confirms the payment.
    if (minimal !== true) {
      checkoutRequest.return_url = `${supabaseUrl}/functions/v1/sumup-webhook`
      if (order.expires_at) checkoutRequest.valid_until = toSumupTimestamp(order.expires_at)
    }

    const response = await fetch('https://api.sumup.com/v0.1/checkouts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sumupApiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(checkoutRequest),
    })
    const checkout = await response.json()
    const checkoutUrl = checkout.hosted_checkout_url || checkout.hosted_checkout?.hosted_checkout_url
    if (!response.ok || !checkout.id || !checkoutUrl) {
      console.error('SumUp checkout creation failed', response.status, checkout)
      await admin.from('payment_attempts').update({ status: 'failed' }).eq('id', attempt.id)
      throw new Error(getSumupErrorMessage(checkout))
    }
    await admin.from('payment_attempts').update({ sumup_checkout_id: checkout.id }).eq('id', attempt.id)
    if (order.payment_status === 'failed') {
      await admin.from('orders').update({ payment_status: 'pending' }).eq('id', order.id).eq('payment_status', 'failed')
    }
    console.log('SumUp hosted checkout created', { checkoutId: checkout.id, minimal: minimal === true })
    return jsonResponse({ checkoutUrl }, 201)
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'Could not start payment.' }, 400)
  }
})