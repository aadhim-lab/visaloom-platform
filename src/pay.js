// Online payment through Razorpay payment links, switched on by RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.
import { createHmac } from 'node:crypto';
import { config } from './config.js';
import { same } from './crypto.js';

export async function paymentLink({ code, amount, name, email, reference }) {
  const { id, secret, url } = config.razorpay;
  const r = await fetch(`${url}/v1/payment_links`, {
    method: 'POST', signal: AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` },
    body: JSON.stringify({ amount: amount * 100, currency: 'INR', reference_id: reference, description: `Visavara ${code}`, customer: { name, email }, notify: { email: false, sms: false }, callback_url: `${config.siteUrl}/api/pay/return`, callback_method: 'get' }),
  });
  if (!r.ok) throw new Error(`The payment provider refused the request (${r.status})`);
  const d = await r.json();
  return { id: d.id, url: d.short_url };
}
/** The provider signs what it sends back, so a made-up address in the browser cannot mark anything as paid. */
export function verified(x) {
  const text = ['razorpay_payment_link_id', 'razorpay_payment_link_reference_id', 'razorpay_payment_link_status', 'razorpay_payment_id'].map(k => String(x[k] || '')).join('|');
  return x.razorpay_payment_link_status === 'paid' && same(createHmac('sha256', config.razorpay.secret).update(text).digest('hex'), String(x.razorpay_signature || ''));
}
