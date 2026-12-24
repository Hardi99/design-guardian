-- Aperçus en WebP (~6× plus légers qu'un PNG avec photo).
-- À appliquer AVANT de déployer le serveur : sinon Storage refuse les images de type image/webp.
UPDATE storage.buckets
SET allowed_mime_types = ARRAY['application/json', 'image/png', 'image/svg+xml', 'image/webp']
WHERE id = 'snapshots';
