CREATE TABLE IF NOT EXISTS post_images (
  post_id UUID CONSTRAINT pk_post_images PRIMARY KEY,
  storage_key UUID NOT NULL,
  uploaded_by_id UUID NOT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  size_bytes INTEGER NOT NULL,
  preview_bytes BYTEA,
  CONSTRAINT ck_post_images__preview_size CHECK (octet_length(preview_bytes) = size_bytes),
  CONSTRAINT fk_post_images__post_id FOREIGN KEY (post_id) REFERENCES post_details (post_id) ON DELETE CASCADE,
  CONSTRAINT uq_post_images__storage_key UNIQUE (storage_key),
  CONSTRAINT fk_post_images__uploaded_by_id FOREIGN KEY (uploaded_by_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT ck_post_images__size_bytes CHECK (size_bytes BETWEEN 1 AND 5242880)
);
CREATE INDEX IF NOT EXISTS idx_post_images__uploaded_by_id ON post_images (uploaded_by_id);

COMMENT ON TABLE post_images IS 'Current cover per post, with a unique storage key per replacement.';
COMMENT ON COLUMN post_images.post_id IS 'Post controlling visibility and editing rights.';
COMMENT ON COLUMN post_images.storage_key IS 'UUIDv7 suffix of the private object path. No user file names are retained.';
COMMENT ON COLUMN post_images.uploaded_by_id IS 'Post author or administrator who saved this cover.';
COMMENT ON COLUMN post_images.uploaded_at IS 'Last successful replacement.';
COMMENT ON COLUMN post_images.size_bytes IS 'Size of the metadata-stripped WebP rendition.';
COMMENT ON COLUMN post_images.preview_bytes IS 'Disposable local preview only. Production stores image bytes in a private S3 bucket.';
