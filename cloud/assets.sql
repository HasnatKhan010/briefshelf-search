-- One row per upload. Keep the cleanup record even when the parent is deleted.
CREATE TABLE IF NOT EXISTS design_assets (
    id uuid PRIMARY KEY,
    workspace uuid REFERENCES spaces(id) ON DELETE SET NULL,
    uploader uuid NOT NULL,
    parts text[] NOT NULL DEFAULT '{}',
    total smallint NOT NULL CHECK (total BETWEEN 1 AND 4),
    bytes integer NOT NULL DEFAULT 0 CHECK (bytes BETWEEN 0 AND 8000000),
    expires_at timestamptz DEFAULT (now() + interval '24 hours'),
    CHECK (cardinality(parts) <= total)
);
CREATE INDEX IF NOT EXISTS design_assets_workspace ON design_assets(workspace);
