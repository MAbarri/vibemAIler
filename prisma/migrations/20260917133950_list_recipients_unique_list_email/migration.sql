-- Clean up any existing duplicate (listId, email) rows before the new unique
-- constraint below can be added. Keeps the earliest row (lowest id) per pair
-- and deletes the rest. Safe/idempotent to run even if there are no
-- duplicates at all.
DELETE FROM "list_recipients" a
USING "list_recipients" b
WHERE a."id" > b."id"
  AND a."listId" = b."listId"
  AND a."email" = b."email";

-- Replace the old non-unique indexes with a single unique constraint: a
-- recipient can only appear once per list. This also covers listId-only
-- lookups (leftmost-prefix of the composite index), so the separate
-- listId-only index is no longer needed.
DROP INDEX "list_recipients_listId_idx";
DROP INDEX "list_recipients_listId_email_idx";

-- AlterTable
CREATE UNIQUE INDEX "list_recipients_listId_email_key" ON "list_recipients"("listId", "email");
