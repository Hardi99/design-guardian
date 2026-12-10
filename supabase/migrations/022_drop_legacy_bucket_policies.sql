-- Audit 2026-12-10 : règles des anciens buckets svg-files / design-guardian (ère webapp-upload,
-- avant le plugin). Elles filtraient sur storage.foldername(projects.name) : incohérentes et inutiles.
-- Les buckets eux-mêmes se suppriment par l'API Storage (tableau de bord), pas en SQL.
DROP POLICY IF EXISTS "Users can delete own SVG files" ON storage.objects;
DROP POLICY IF EXISTS "Users can upload SVG files" ON storage.objects;
DROP POLICY IF EXISTS "Users can view own SVG files" ON storage.objects;
