ALTER TABLE media DROP CONSTRAINT media_content_type_check;
ALTER TABLE media ADD CONSTRAINT media_content_type_check
  CHECK (content_type IN ('image/webp','video/mp4','video/webm'));
ALTER TABLE media ALTER COLUMN width DROP NOT NULL;
ALTER TABLE media ALTER COLUMN height DROP NOT NULL;
