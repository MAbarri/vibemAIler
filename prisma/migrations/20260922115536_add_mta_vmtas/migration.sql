-- CreateTable
CREATE TABLE "mta_vmtas" (
    "id" SERIAL NOT NULL,
    "mtaServerId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "label" TEXT,
    "type" TEXT NOT NULL,
    "sourceIp" TEXT,
    "heloDomain" TEXT,
    "relayHost" TEXT,
    "relayPort" INTEGER,
    "relayUsername" TEXT,
    "relayPassword" TEXT,
    "needsReview" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mta_vmtas_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "mta_vmtas_mtaServerId_name_key" ON "mta_vmtas"("mtaServerId", "name");

-- AddForeignKey
ALTER TABLE "mta_vmtas" ADD CONSTRAINT "mta_vmtas_mtaServerId_fkey" FOREIGN KEY ("mtaServerId") REFERENCES "mta_servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Data migration: back-fill one "direct" MtaVmta per existing MtaServer, so
-- already-installed servers (which previously had one implicit, DB-less
-- <virtual-mta> block rendered inline from name/host — see the old
-- mtaServerInstall.ts) get a matching row that can just be edited in place
-- instead of starting from scratch.
--
-- `name` reproduces the exact same sanitizeVmtaName() logic that was used to
-- name the already-uploaded /etc/pmta/vmtas/<name>.conf file on disk, so a
-- later "reapply" touches that same file rather than creating a duplicate.
--
-- `sourceIp` is only populated when `host` is already a literal IPv4
-- address; otherwise it's left NULL and `needsReview` is set, since a
-- hostname was very likely what caused the "no compatible source IP
-- configured" / 0.0.0.0 bind bug this whole feature was built to fix.
INSERT INTO "mta_vmtas" ("mtaServerId", "name", "label", "type", "sourceIp", "heloDomain", "needsReview", "updatedAt")
SELECT
  "id",
  COALESCE(
    NULLIF(
      TRIM(BOTH '-' FROM REGEXP_REPLACE(LOWER(TRIM("name")), '[^a-z0-9-]+', '-', 'g')),
      ''
    ),
    'vmta'
  ),
  'Direct (migrated)',
  'direct',
  CASE WHEN "host" ~ '^(\d{1,3}\.){3}\d{1,3}$' THEN "host" ELSE NULL END,
  "host",
  CASE WHEN "host" ~ '^(\d{1,3}\.){3}\d{1,3}$' THEN false ELSE true END,
  CURRENT_TIMESTAMP
FROM "mta_servers";

