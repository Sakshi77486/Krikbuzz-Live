-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('USER', 'ADMIN');

-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('LIVE', 'UPCOMING', 'COMPLETED');

-- CreateEnum
CREATE TYPE "TeamSide" AS ENUM ('TEAM_A', 'TEAM_B');

-- CreateEnum
CREATE TYPE "InningsStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "ExtraType" AS ENUM ('NONE', 'WIDE', 'NO_BALL', 'BYE', 'LEG_BYE', 'NO_BALL_BYE', 'NO_BALL_LEG_BYE');

-- CreateEnum
CREATE TYPE "WicketType" AS ENUM ('BOWLED', 'CAUGHT', 'LBW', 'RUN_OUT', 'STUMPED', 'HIT_WICKET', 'OBSTRUCTING_FIELD', 'RETIRED_HURT', 'RETIRED_OUT', 'HIT_BALL_TWICE', 'TIMED_OUT');

-- CreateEnum
CREATE TYPE "PredictionBucket" AS ENUM ('ZERO_TO_FIVE', 'SIX_TO_TEN', 'ELEVEN_PLUS');

-- CreateEnum
CREATE TYPE "ChatMessageStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "passwordHash" VARCHAR(255) NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'USER',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Match" (
    "id" TEXT NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "teamAName" VARCHAR(100) NOT NULL,
    "teamAShortName" VARCHAR(20) NOT NULL,
    "teamBName" VARCHAR(100) NOT NULL,
    "teamBShortName" VARCHAR(20) NOT NULL,
    "status" "MatchStatus" NOT NULL DEFAULT 'UPCOMING',
    "venue" VARCHAR(200),
    "scheduledAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Match_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Innings" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "inningsNumber" INTEGER NOT NULL,
    "battingTeam" "TeamSide" NOT NULL,
    "bowlingTeam" "TeamSide" NOT NULL,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "wickets" INTEGER NOT NULL DEFAULT 0,
    "legalBalls" INTEGER NOT NULL DEFAULT 0,
    "extras" INTEGER NOT NULL DEFAULT 0,
    "status" "InningsStatus" NOT NULL DEFAULT 'NOT_STARTED',

    CONSTRAINT "Innings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Ball" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "inningsId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "overNumber" INTEGER NOT NULL,
    "ballNumber" INTEGER NOT NULL,
    "batter" VARCHAR(100) NOT NULL,
    "bowler" VARCHAR(100) NOT NULL,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "batterRuns" INTEGER NOT NULL DEFAULT 0,
    "extras" INTEGER NOT NULL DEFAULT 0,
    "extraType" "ExtraType" NOT NULL DEFAULT 'NONE',
    "isWicket" BOOLEAN NOT NULL DEFAULT false,
    "wicketType" "WicketType",
    "commentary" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Ball_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Prediction" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "inningsId" TEXT NOT NULL,
    "overNumber" INTEGER NOT NULL,
    "bucket" "PredictionBucket" NOT NULL,
    "points" INTEGER,
    "actualBucket" "PredictionBucket",
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Prediction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "text" VARCHAR(2000) NOT NULL,
    "status" "ChatMessageStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_role_idx" ON "User"("role");

-- CreateIndex
CREATE INDEX "Match_status_scheduledAt_idx" ON "Match"("status", "scheduledAt");

-- CreateIndex
CREATE INDEX "Innings_matchId_status_idx" ON "Innings"("matchId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Innings_matchId_inningsNumber_key" ON "Innings"("matchId", "inningsNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Innings_matchId_id_key" ON "Innings"("matchId", "id");

-- CreateIndex
CREATE INDEX "Ball_inningsId_overNumber_ballNumber_idx" ON "Ball"("inningsId", "overNumber", "ballNumber");

-- CreateIndex
CREATE INDEX "Ball_matchId_createdAt_idx" ON "Ball"("matchId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Ball_matchId_seq_key" ON "Ball"("matchId", "seq");

-- CreateIndex
CREATE INDEX "Prediction_matchId_inningsId_overNumber_idx" ON "Prediction"("matchId", "inningsId", "overNumber");

-- CreateIndex
CREATE INDEX "Prediction_userId_createdAt_idx" ON "Prediction"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Prediction_userId_matchId_inningsId_overNumber_key" ON "Prediction"("userId", "matchId", "inningsId", "overNumber");

-- CreateIndex
CREATE INDEX "ChatMessage_matchId_status_createdAt_idx" ON "ChatMessage"("matchId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ChatMessage_userId_createdAt_idx" ON "ChatMessage"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "Innings" ADD CONSTRAINT "Innings_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_matchId_inningsId_fkey" FOREIGN KEY ("matchId", "inningsId") REFERENCES "Innings"("matchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_matchId_inningsId_fkey" FOREIGN KEY ("matchId", "inningsId") REFERENCES "Innings"("matchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Innings"
ADD CONSTRAINT "Innings_inningsNumber_positive_check" CHECK ("inningsNumber" > 0),
ADD CONSTRAINT "Innings_batting_and_bowling_teams_differ_check" CHECK ("battingTeam" <> "bowlingTeam"),
ADD CONSTRAINT "Innings_totals_nonnegative_check" CHECK ("runs" >= 0 AND "wickets" BETWEEN 0 AND 10 AND "legalBalls" >= 0 AND "extras" >= 0);

ALTER TABLE "Ball"
ADD CONSTRAINT "Ball_sequence_positive_check" CHECK ("seq" > 0),
ADD CONSTRAINT "Ball_over_and_ball_numbers_valid_check" CHECK ("overNumber" >= 0 AND "ballNumber" BETWEEN 1 AND 6),
ADD CONSTRAINT "Ball_run_totals_consistent_check" CHECK ("runs" >= 0 AND "batterRuns" >= 0 AND "extras" >= 0 AND "runs" = "batterRuns" + "extras"),
ADD CONSTRAINT "Ball_extra_type_consistent_check" CHECK (
    ("extraType" = 'NONE' AND "extras" = 0)
    OR ("extraType" = 'WIDE' AND "batterRuns" = 0 AND "extras" >= 1)
    OR ("extraType" = 'NO_BALL' AND "extras" >= 1)
    OR ("extraType" = 'BYE' AND "batterRuns" = 0 AND "extras" >= 1)
    OR ("extraType" = 'LEG_BYE' AND "batterRuns" = 0 AND "extras" >= 1)
    OR ("extraType" = 'NO_BALL_BYE' AND "batterRuns" = 0 AND "extras" >= 2)
    OR ("extraType" = 'NO_BALL_LEG_BYE' AND "batterRuns" = 0 AND "extras" >= 2)
),
ADD CONSTRAINT "Ball_wicket_type_consistent_check" CHECK ("isWicket" = ("wicketType" IS NOT NULL));

ALTER TABLE "Prediction"
ADD CONSTRAINT "Prediction_overNumber_nonnegative_check" CHECK ("overNumber" >= 0);

ALTER TABLE "ChatMessage"
ADD CONSTRAINT "ChatMessage_text_nonempty_check" CHECK (length(trim("text")) > 0);
