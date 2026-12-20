CREATE TABLE "BlockedDate" (
  "id" TEXT NOT NULL,
  "outletId" TEXT NOT NULL,
  "date" TIMESTAMP(3) NOT NULL,
  "reason" TEXT NOT NULL,
  CONSTRAINT "BlockedDate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BlockedDate_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "BlockedDate_outletId_date_key" ON "BlockedDate"("outletId", "date");
