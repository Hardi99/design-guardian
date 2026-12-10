import { describe, it, expect, vi, beforeEach } from 'vitest';
import Stripe from 'stripe';

// Le webhook Stripe est la seule porte qui fait passer un compte en Pro : il ne doit croire
// qu'un événement signé avec le secret du webhook. Signatures générées en local, sans réseau.
const m = vi.hoisted(() => ({ applyStripeEvent: vi.fn(async () => undefined) }));
vi.mock('../services/payments.service.js', () => ({
  applyStripeEvent: m.applyStripeEvent,
  createUserCheckoutSession: vi.fn(),
  createUserPortalSession: vi.fn(),
}));
vi.mock('../config/supabase.js', () => ({
  getSupabaseClient: () => ({}),
  getSupabaseStorage: () => ({ from: () => ({}) }),
}));

import { createApp } from '../app.js';
import { loadEnv } from '../config/env.js';

const SECRET = 'whsec_test_secret';
const payload = JSON.stringify({
  id: 'evt_1', object: 'event', type: 'checkout.session.completed',
  data: { object: { metadata: { user_id: 'u1', plan: 'pro' }, subscription: 'sub_1' } },
});

function post(body: string, signature?: string) {
  return createApp().request('/api/payments/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(signature ? { 'stripe-signature': signature } : {}) },
    body,
  });
}

function configure(secretKey: string, webhookSecret: string) {
  process.env.STRIPE_SECRET_KEY = secretKey;
  process.env.STRIPE_WEBHOOK_SECRET = webhookSecret;
  loadEnv();
}

describe('POST /api/payments/webhook', () => {
  beforeEach(() => { vi.clearAllMocks(); configure('sk_test_x', SECRET); });

  it('signature valide : l’événement est appliqué', async () => {
    const sig = Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
    const res = await post(payload, sig);
    expect(res.status).toBe(200);
    expect(m.applyStripeEvent).toHaveBeenCalledWith(expect.objectContaining({ id: 'evt_1', type: 'checkout.session.completed' }));
  });

  it('sans signature : 400, rien n’est appliqué', async () => {
    const res = await post(payload);
    expect(res.status).toBe(400);
    expect(m.applyStripeEvent).not.toHaveBeenCalled();
  });

  it('signée avec un autre secret : 400 (faux « paiement » forgé)', async () => {
    const sig = Stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_pirate' });
    expect((await post(payload, sig)).status).toBe(400);
    expect(m.applyStripeEvent).not.toHaveBeenCalled();
  });

  it('corps modifié après signature : 400', async () => {
    const sig = Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
    expect((await post(payload.replace('"pro"', '"team"'), sig)).status).toBe(400);
    expect(m.applyStripeEvent).not.toHaveBeenCalled();
  });

  it('webhook non configuré : 503', async () => {
    configure('sk_test_x', '');
    expect((await post(payload, 'x')).status).toBe(503);
    expect(m.applyStripeEvent).not.toHaveBeenCalled();
  });

  it('échec en base : 500, pour que Stripe renvoie l’événement plus tard', async () => {
    m.applyStripeEvent.mockRejectedValueOnce(new Error('db down'));
    const sig = Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
    expect((await post(payload, sig)).status).toBe(500);
  });
});
