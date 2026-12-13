import { supabase } from '../lib/supabase'
import type { HostedCheckoutMode } from '../lib/onlinePayment'
import type { CartItem, FulfillmentLocation, Order, PaymentMethod } from '../lib/types'

async function getFunctionErrorMessage(error: unknown, fallback: string): Promise<string> {
  const response = (error as { context?: unknown })?.context
  if (response instanceof Response) {
    const body = await response.clone().json().catch(() => null) as { error?: unknown } | null
    if (typeof body?.error === 'string') return body.error
  }
  return error instanceof Error && error.message ? error.message : fallback
}

interface CreateOrderInput {
  fulfillmentLocation: FulfillmentLocation
  customerNote: string
  paymentMethod: PaymentMethod
  items: CartItem[]
  idempotencyKey: string
  statusToken: string
}

export interface CreateOrderResult {
  orderId: string
  orderNumber: number
  statusToken: string
  checkoutUrl: string | null
  expiresAt: string | null
}

export async function createOrder(input: CreateOrderInput): Promise<CreateOrderResult> {
  if (!supabase) {
    throw new Error('Ordering requires a configured Supabase project.')
  }

  const { data, error } = await supabase.functions.invoke<CreateOrderResult>('create-order', {
    body: input,
  })

  if (error) throw new Error(await getFunctionErrorMessage(error, 'Could not create order.'))
  if (!data?.orderId) throw new Error('The order service returned an invalid response.')
  return data
}

export async function getOrderStatus(orderId: string, statusToken: string): Promise<Order> {
  if (!supabase) {
    throw new Error('Ordering requires a configured Supabase project.')
  }

  const { data, error } = await supabase.functions.invoke<Order>('get-order-status', {
    body: { orderId, statusToken },
  })

  if (error) throw new Error(await getFunctionErrorMessage(error, 'Could not load order.'))
  if (!data?.id) throw new Error('The order service returned an invalid response.')
  return data
}

export async function startSumupPayment(orderId: string, statusToken: string, mode: HostedCheckoutMode): Promise<string> {
  if (!supabase) throw new Error('Ordering requires a configured Supabase project.')
  const { data, error } = await supabase.functions.invoke<{ checkoutUrl: string }>('create-sumup-checkout', {
    body: { orderId, statusToken, minimal: mode === 'minimal' },
  })
  if (error) throw new Error(await getFunctionErrorMessage(error, 'Could not start payment.'))
  if (!data?.checkoutUrl) throw new Error('The payment service returned an invalid response.')
  return data.checkoutUrl
}