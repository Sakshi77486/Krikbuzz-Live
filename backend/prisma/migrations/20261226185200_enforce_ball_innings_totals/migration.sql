CREATE FUNCTION "ball_legal_count"("extra_type" "ExtraType")
RETURNS INTEGER
LANGUAGE SQL
IMMUTABLE
AS $$
    SELECT CASE
        WHEN "extra_type" IN ('WIDE', 'NO_BALL', 'NO_BALL_BYE', 'NO_BALL_LEG_BYE') THEN 0
        ELSE 1
    END
$$;

CREATE FUNCTION "apply_innings_ball_delta"(
    "target_match_id" TEXT,
    "target_innings_id" TEXT,
    "runs_delta" INTEGER,
    "wickets_delta" INTEGER,
    "legal_balls_delta" INTEGER,
    "extras_delta" INTEGER
)
RETURNS VOID
LANGUAGE SQL
AS $$
    UPDATE "Innings"
    SET
        "runs" = "runs" + "runs_delta",
        "wickets" = "wickets" + "wickets_delta",
        "legalBalls" = "legalBalls" + "legal_balls_delta",
        "extras" = "extras" + "extras_delta"
    WHERE "matchId" = "target_match_id" AND "id" = "target_innings_id"
$$;

CREATE FUNCTION "sync_innings_from_ball"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        PERFORM "apply_innings_ball_delta"(
            NEW."matchId",
            NEW."inningsId",
            NEW."runs",
            NEW."isWicket"::INTEGER,
            "ball_legal_count"(NEW."extraType"),
            NEW."extras"
        );
        RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
        PERFORM "apply_innings_ball_delta"(
            OLD."matchId",
            OLD."inningsId",
            -OLD."runs",
            -OLD."isWicket"::INTEGER,
            -"ball_legal_count"(OLD."extraType"),
            -OLD."extras"
        );
        RETURN OLD;
    ELSIF OLD."matchId" = NEW."matchId" AND OLD."inningsId" = NEW."inningsId" THEN
        PERFORM "apply_innings_ball_delta"(
            NEW."matchId",
            NEW."inningsId",
            NEW."runs" - OLD."runs",
            NEW."isWicket"::INTEGER - OLD."isWicket"::INTEGER,
            "ball_legal_count"(NEW."extraType") - "ball_legal_count"(OLD."extraType"),
            NEW."extras" - OLD."extras"
        );
        RETURN NEW;
    ELSE
        PERFORM "apply_innings_ball_delta"(
            OLD."matchId",
            OLD."inningsId",
            -OLD."runs",
            -OLD."isWicket"::INTEGER,
            -"ball_legal_count"(OLD."extraType"),
            -OLD."extras"
        );
        PERFORM "apply_innings_ball_delta"(
            NEW."matchId",
            NEW."inningsId",
            NEW."runs",
            NEW."isWicket"::INTEGER,
            "ball_legal_count"(NEW."extraType"),
            NEW."extras"
        );
        RETURN NEW;
    END IF;
END;
$$;

CREATE TRIGGER "Ball_sync_innings_totals"
AFTER INSERT OR UPDATE OR DELETE ON "Ball"
FOR EACH ROW
EXECUTE FUNCTION "sync_innings_from_ball"();
