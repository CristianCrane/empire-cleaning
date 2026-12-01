-- Each refund attempt says what it gives back for and which payment it
-- gives back (#534's refunds batch 4), so the Clock reads them by kind, not
-- by guessing from for_id, and a Deposit's give-back, which has no Charge,
-- is one too. Those already made are filled in as the server read them:
-- a credit's has its Bill, a Bill paid twice's is for its own Charge, and
-- every other is a Job's
CREATE TYPE "refund_kind" AS ENUM('job', 'paid_twice', 'credit', 'deposit');--> statement-breakpoint
ALTER TABLE "refund_attempts" ADD COLUMN "kind" "refund_kind";--> statement-breakpoint
ALTER TABLE "refund_attempts" ADD COLUMN "charge_ref" text;--> statement-breakpoint
UPDATE "refund_attempts" a SET
  "kind" = CASE
    WHEN a."credit_bill_id" IS NOT NULL THEN 'credit'::"refund_kind"
    WHEN a."for_id" = a."charge_id" THEN 'paid_twice'::"refund_kind"
    ELSE 'job'::"refund_kind"
  END,
  "charge_ref" = c."gateway_ref"
FROM "charges" c WHERE c."id" = a."charge_id";--> statement-breakpoint
ALTER TABLE "refund_attempts" ALTER COLUMN "kind" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "refund_attempts" ALTER COLUMN "charge_ref" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "refund_attempts" ALTER COLUMN "charge_id" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "refund_attempts_charge_ref_idx" ON "refund_attempts" ("charge_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "refund_attempts_deposit_idx" ON "refund_attempts" ("charge_ref") WHERE "kind" = 'deposit' and "status" <> 'refused';
