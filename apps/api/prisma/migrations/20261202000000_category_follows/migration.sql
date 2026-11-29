-- CreateTable
CREATE TABLE "CategoryFollow" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CategoryFollow_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "CategoryFollow_userId_slug_key" ON "CategoryFollow"("userId", "slug");

-- CreateIndex
CREATE INDEX "CategoryFollow_slug_idx" ON "CategoryFollow"("slug");
