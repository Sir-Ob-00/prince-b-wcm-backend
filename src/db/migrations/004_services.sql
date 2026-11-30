CREATE TABLE services (
  id text PRIMARY KEY,
  publication_status text NOT NULL CHECK (publication_status IN ('draft','published')),
  sort_order integer NOT NULL DEFAULT 0,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX services_public_order ON services(publication_status,sort_order,id);
