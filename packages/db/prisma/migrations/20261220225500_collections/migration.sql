CREATE TABLE "Collection" (
  "id" TEXT NOT NULL,
  "cityId" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  CONSTRAINT "Collection_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Collection_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Collection_slug_key" ON "Collection"("slug");
CREATE TABLE "OutletCollection" (
  "outletId" TEXT NOT NULL,
  "collectionId" TEXT NOT NULL,
  CONSTRAINT "OutletCollection_pkey" PRIMARY KEY ("outletId", "collectionId"),
  CONSTRAINT "OutletCollection_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "OutletCollection_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
