import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth.middleware.js';
import { getSupabaseClient, getSupabaseStorage } from '../config/supabase.js';
import { getStripe } from '../services/stripe.service.js';
import { purgeAccount } from '../services/purge.service.js';
import type { ErrorResponse } from '../types/api.js';
import type { UserEnv } from '../types/hono.js';

const accountRouter = new Hono<UserEnv>();

// DELETE /api/account — droit à l'effacement (RGPD) : le compte connecté, et lui seul.
// Abonnement Stripe annulé, Storage purgé, puis utilisateur supprimé (cascade profil, liens).
accountRouter.delete('/', authMiddleware, async (c) => {
  try {
    await purgeAccount(getSupabaseClient(), getSupabaseStorage(), getStripe(), c.get('userId'));
    return c.json({ deleted: true });
  } catch (e) {
    console.error('[account] suppression impossible', e);
    return c.json<ErrorResponse>({ error: 'Account deletion failed' }, 500);
  }
});

export { accountRouter };
