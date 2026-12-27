ALTER TABLE "ChatMessage"
DROP CONSTRAINT "ChatMessage_matchId_fkey";

ALTER TABLE "ChatMessage"
ALTER COLUMN "matchId" DROP NOT NULL;

ALTER TABLE "ChatMessage"
ADD CONSTRAINT "ChatMessage_matchId_fkey"
FOREIGN KEY ("matchId") REFERENCES "Match"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "ChatMessage_status_createdAt_idx"
ON "ChatMessage"("status", "createdAt");
