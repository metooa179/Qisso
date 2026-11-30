-- PRD §23: user-run group chatrooms. A group carries its own avatar, rules and
-- invite token; members can be appointed ADMIN, muted for a while or removed,
-- and staff can suspend a group that broke the rules without deleting history.

ALTER TABLE "ChatRoom" ADD COLUMN "avatarUrl" TEXT;
ALTER TABLE "ChatRoom" ADD COLUMN "rules" TEXT;
ALTER TABLE "ChatRoom" ADD COLUMN "inviteCode" TEXT;
ALTER TABLE "ChatRoom" ADD COLUMN "inviteEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ChatRoom" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE "ChatRoom" ADD COLUMN "suspendedReason" TEXT;
ALTER TABLE "ChatRoom" ADD COLUMN "suspendedAt" DATETIME;
ALTER TABLE "ChatRoom" ADD COLUMN "suspendedBy" TEXT;

ALTER TABLE "ChatMember" ADD COLUMN "mutedUntil" DATETIME;
ALTER TABLE "ChatMember" ADD COLUMN "mutedBy" TEXT;
ALTER TABLE "ChatMember" ADD COLUMN "mutedReason" TEXT;

ALTER TABLE "ChatMessage" ADD COLUMN "mediaUrl" TEXT;
ALTER TABLE "ChatMessage" ADD COLUMN "mediaType" TEXT;

CREATE UNIQUE INDEX "ChatRoom_inviteCode_key" ON "ChatRoom"("inviteCode");
CREATE INDEX "ChatRoom_status_idx" ON "ChatRoom"("status");
