-- Audit 2026-12-10 : index doublons d'une contrainte UNIQUE (qui crée déjà son propre index).
-- Aucune requête n'y perd : projects_api_key_key, device_links_code_key et profiles_figma_id_key restent.
DROP INDEX IF EXISTS public.idx_projects_api_key;
DROP INDEX IF EXISTS public.idx_device_links_code;
DROP INDEX IF EXISTS public.idx_profiles_figma_id;
