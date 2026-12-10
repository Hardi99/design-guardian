-- Bug préexistant (trouvé pendant l'audit 2026-12-10) : `authenticated` n'avait aucun droit
-- SELECT sur profiles, donc le tableau de bord de la webapp lisait toujours « free » (lecture
-- refusée, sans erreur visible). La RLS (« Users can view own profile ») limite à sa propre ligne.
GRANT SELECT ON public.profiles TO authenticated;
