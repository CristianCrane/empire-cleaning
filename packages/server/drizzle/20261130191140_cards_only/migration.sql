-- A Bill is paid by card only (#562): its bank debit's state goes, with
-- the Bill's "processing" status, when it began clearing, and which way an
-- attempt was on its way. A bank debit still clearing would lose the state
-- that settles it, so the migration stops and names its Bills: deploy again
-- once each has cleared or failed (the old server, still serving, settles
-- it). A Bill processing with no payment on its page as an attempt (one
-- paid from before they were, 20261124174636_page_payments) nothing will
-- settle, as settleBill reads only those, so it's named apart, to settle
-- by hand
DO $$
DECLARE clearing text; stuck text;
BEGIN
  -- compared as text: a fresh database runs every migration in one
  -- transaction, where an enum value added earlier in it can't be named yet
  WITH b AS (
    SELECT bill."number", bill."status"::text = 'processing' AS processing,
      EXISTS (
        SELECT 1 FROM "charge_attempts" a
        WHERE a."kind"::text = 'bill' AND a."for_id" = bill."id"
          AND a."request"->>'call' = 'bill'
      ) AS on_page,
      EXISTS (
        SELECT 1 FROM "charge_attempts" a
        WHERE a."kind"::text = 'bill' AND a."for_id" = bill."id"
          AND a."status"::text = 'processing' AND a."processing_by"::text = 'bank'
      ) AS debiting
    FROM "bills" bill
  )
  SELECT
    string_agg('EC-' || lpad("number"::text, 6, '0'), ', ' ORDER BY "number")
      FILTER (WHERE debiting OR (processing AND on_page)),
    string_agg('EC-' || lpad("number"::text, 6, '0'), ', ' ORDER BY "number")
      FILTER (WHERE processing AND NOT on_page AND NOT debiting)
  INTO clearing, stuck
  FROM b;
  IF clearing IS NOT NULL OR stuck IS NOT NULL THEN
    RAISE EXCEPTION '%', concat_ws('; ',
      'a bank payment is still clearing on bill(s) ' || clearing || ': deploy again once it has cleared or failed',
      'bill(s) ' || stuck || ' wait on a bank payment with no attempt from its page, which nothing will settle: set each to paid or due by hand, from its PaymentIntent in Stripe, then deploy again');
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