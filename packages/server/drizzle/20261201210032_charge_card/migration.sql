-- A Charge keeps the card it was taken from, and so does its attempt once
-- taken, so a refund's email names the card the money goes back to (#534
-- F14). Charges taken before this have none, and say "the card you paid
-- with". A refund can now be the Office's, of a paid Bill (ADR-0038)
ALTER TYPE "refund_kind" ADD VALUE 'bill';--> statement-breakpoint
ALTER TABLE "charge_attempts" ADD COLUMN "card" jsonb;--> statement-breakpoint
ALTER TABLE "charges" ADD COLUMN "card" jsonb;
