CREATE TABLE "stuck_refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"kind" "refund_kind" NOT NULL,
	"for_id" uuid NOT NULL,
	"client_id" uuid,
	"charge_ref" text,
	"card" jsonb,
	"amount_cents" integer NOT NULL,
	"reason" text,
	"made_at" timestamp with time zone,
	"since" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "stuck_refunds_open_idx" ON "stuck_refunds" ("kind","for_id") WHERE "resolved_at" is null and "kind" <> 'deposit';--> statement-breakpoint
CREATE UNIQUE INDEX "stuck_refunds_open_deposit_idx" ON "stuck_refunds" ("for_id","charge_ref") WHERE "resolved_at" is null and "kind" = 'deposit';