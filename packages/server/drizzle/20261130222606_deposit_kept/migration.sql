-- A Deposit whose give-back the provider made and failed since is kept:
-- closed, so it holds its Quote no longer, but never read as refunded
-- (#534's refunds batch 4, critical review C8). Nothing is filled in: a
-- Deposit's give-back is a refund attempt only from that batch on, so no
-- earlier one is known to have failed
ALTER TYPE "charge_attempt_status" ADD VALUE 'kept';
