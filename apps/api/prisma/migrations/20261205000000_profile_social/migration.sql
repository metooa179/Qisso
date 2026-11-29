-- Profile identity: a public handle, a bio, a cover and a country.
ALTER TABLE "User" ADD COLUMN "username" TEXT;
ALTER TABLE "User" ADD COLUMN "bio" TEXT;
ALTER TABLE "User" ADD COLUMN "coverUrl" TEXT;
ALTER TABLE "User" ADD COLUMN "country" TEXT;
ALTER TABLE "User" ADD COLUMN "profileVisibility" TEXT NOT NULL DEFAULT 'PUBLIC';

CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- Private profiles gate follows behind a request, so an edge needs a state.
ALTER TABLE "Follow" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'ACCEPTED';
ALTER TABLE "Follow" ADD COLUMN "respondedAt" DATETIME;

CREATE INDEX "Follow_followingId_status_idx" ON "Follow"("followingId", "status");

-- Blocks, one row per direction.
CREATE TABLE "Block" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "blockerId" TEXT NOT NULL,
    "blockedId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Block_blockerId_fkey" FOREIGN KEY ("blockerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Block_blockedId_fkey" FOREIGN KEY ("blockedId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "Block_blockerId_blockedId_key" ON "Block"("blockerId", "blockedId");
CREATE INDEX "Block_blockedId_idx" ON "Block"("blockedId");
