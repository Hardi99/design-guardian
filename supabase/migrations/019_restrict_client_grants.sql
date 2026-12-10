-- Audit 2026-12-10 : les rôles clients (clé anon publique de la webapp, avec ou sans session)
-- ne doivent plus écrire directement dans les tables métier.
--
-- Faille corrigée : un compte connecté pouvait faire
--   supabase.from('profiles').update({ plan: 'pro' })               → Pro gratuit (plan lu par le plugin)
--   supabase.from('projects').insert({ ..., plan: 'pro' }) / update → idem via projects.plan
-- (les politiques RLS ne vérifiaient que la propriété de la ligne, pas les colonnes).
--
-- La webapp ne fait que des lectures (profiles.plan) ; toutes les écritures passent par le
-- backend (clé service_role, non concernée) ou par des fonctions SECURITY DEFINER (création
-- du profil à l'inscription). Les lectures et les politiques RLS sont inchangées.

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.profiles, public.projects, public.assets, public.versions, public.device_links
  FROM anon, authenticated;

-- nps_responses : déjà sans droit client (016) ; TRUNCATE ignore la RLS, on le ferme partout.
REVOKE TRUNCATE ON public.nps_responses FROM anon, authenticated;
