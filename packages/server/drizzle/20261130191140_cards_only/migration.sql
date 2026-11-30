-- A Bill is paid by card only (#562): its bank debit's state goes, with
-- the Bill's "processing" status, when it began clearing, and which way an
-- attempt was on its way. A bank debit still clearing would lose the state
-- that settles it, so the migration stops and names its Bills: deploy again
-- once each has cleared or failed (the old server, still serving, settles
-- it). A Bill processing with no attempt (one from before page payments
-- were attempts, 20261124174636_page_payments) nothing will settle, so it's
-- named apart, to settle by hand
DO $$
DECLARE clearing text; stuck text;
BEGIN
  -- compared as text: a fresh database runs every migration in one
  -- transaction, where an enum value added earlier in it can't be named yet
  SELECT
    string_agg('EC-' || lpad(b."number"::text, 6, '0'), ', ' ORDER BY b."number")
      FILTER (WHERE EXISTS (
        SELECT 1 FROM "charge_attempts" a
        WHERE a."kind"::text = 'bill' AND a."for_id" = b."id"
          AND a."status"::text = 'processing' AND a."processing_by"::text = 'bank'
      ) OR (b."status"::text = 'processing' AND EXISTS (
        SELECT 1 FROM "charge_attempts" a
        WHERE a."kind"::text = 'bill' AND a."for_id" = b."id"
      ))),
    string_agg('EC-' || lpad(b."number"::text, 6, '0'), ', ' ORDER BY b."number")
      FILTER (WHERE b."status"::text = 'processing' AND NOT EXISTS (
        SELECT 1 FROM "charge_attempts" a
        WHERE a."kind"::text = 'bill' AND a."for_id" = b."id"
      ))
  INTO clearing, stuck
  FROM "bills" b;
  IF clearing IS NOT NULL OR stuck IS NOT NULL THEN
    RAISE EXCEPTION '%', concat_ws('; ',
      'a bank payment is still clearing on bill(s) ' || clearing || ': deploy again once it has cleared or failed',
      'bill(s) ' || stuck || ' wait on a bank payment with no attempt, which nothing will settle: set each to paid or due by hand, from its PaymentIntent in Stripe, then deploy again');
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