-- The shelf catalogue moves into the database so an admin can add, rename and
-- switch a shelf off without a release. Seeded from CATEGORIES on first boot.
CREATE TABLE "Category" (
    "slug" TEXT NOT NULL PRIMARY KEY,
    "label" TEXT NOT NULL,
    "english" TEXT NOT NULL,
    "group" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE INDEX "Category_group_sortOrder_idx" ON "Category"("group", "sortOrder");
CREATE INDEX "Category_active_sortOrder_idx" ON "Category"("active", "sortOrder");
