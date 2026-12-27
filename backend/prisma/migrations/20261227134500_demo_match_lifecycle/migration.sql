CREATE TYPE "PredictionStatus" AS ENUM ('OPEN', 'SETTLED', 'VOID');

ALTER TABLE "Match"
ADD COLUMN "isDemo" BOOLEAN NOT NULL DEFAULT false;

UPDATE "Match"
SET "isDemo" = true
WHERE "id" = 'demo';

CREATE UNIQUE INDEX "Match_one_active_demo_key"
ON "Match" ("isDemo")
WHERE "isDemo" = true AND "status" <> 'COMPLETED';

ALTER TABLE "Prediction"
ADD COLUMN "status" "PredictionStatus" NOT NULL DEFAULT 'OPEN';

CREATE TABLE "SimulatorLease" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SimulatorLease_pkey" PRIMARY KEY ("id")
);
