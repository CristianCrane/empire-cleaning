-- A Bill is paid by card only (#562): its bank debit's state goes, with
-- the Bill's "processing" status, when it began clearing, and which way an
-- attempt was on its way. A bank debit still clearing would lose the state
-- that settles it, so the migration stops and names its Bills: deploy again
-- once each has cleared or failed (the old server, still serving, settles it)
DO $$
DECLARE clearing text;
BEGIN
  SELECT string_agg('EC-' || lpad(b."number"::text, 6, '0'), ', ' ORDER BY b."number") INTO clearing
  FROM "bills" b
  -- compared as text: a fresh database runs every migration in one
  -- transaction, where an enum value added earlier in it can't be named yet
  WHERE b."status"::text = 'processing'
    OR EXISTS (
      SELECT 1 FROM "charge_attempts" a
      WHERE a."kind"::text = 'bill' AND a."for_id" = b."id"
        AND a."status"::text = 'processing' AND a."processing_by"::text = 'bank'
    );
  IF clearing IS NOT NULL THEN
    RAISE EXCEPTION 'a bank payment is still clearing on bill(s) %: deploy again once it has cleared or failed', clearing;
  END IF;
END
$$;--> statement-breakpoint
ALTER TABLE "bills" DROP CONSTRAINT "bills_processing_since";--> statement-breakpoint
ALTER TABLE "bills" ALTER COLUMN "status" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "bills" ALTER COLUMN "status" DROP DEFAULT;--> statement-breakpoint
DROP TYPE "bill_status";--> statement-breakpoint
CREATE TYPE "bill_status" AS ENUM('due', 'paid', 'void');--> statement-breakpoint
ALTER TABLE "bills" ALTER COLUMN "status" SET DATA TYPE "bill_status" USING "status"::"bill_status";--> statement-breakpoint
ALTER TABLE "bills" ALTER COLUMN "status" SET DEFAULT 'due'::"bill_status";--> statement-breakpoint
ALTER TABLE "bills" DROP COLUMN "clearing_since";--> statement-breakpoint
ALTER TABLE "charge_attempts" DROP COLUMN "processing_by";