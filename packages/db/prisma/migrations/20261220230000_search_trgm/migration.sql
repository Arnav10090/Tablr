CREATE INDEX "Outlet_locality_trgm_idx"
  ON "Outlet" USING GIN (lower("locality") gin_trgm_ops);

CREATE INDEX "MenuPhoto_alt_trgm_idx"
  ON "MenuPhoto" USING GIN (lower("alt") gin_trgm_ops);

CREATE INDEX "Collection_title_trgm_idx"
  ON "Collection" USING GIN (lower("title") gin_trgm_ops);
