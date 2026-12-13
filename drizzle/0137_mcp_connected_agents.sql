CREATE TYPE "public"."agent_access" AS ENUM('off', 'read', 'read_write');--> statement-breakpoint
CREATE TYPE "public"."mcp_call_outcome" AS ENUM('ok', 'forbidden', 'invalid', 'rate_limited', 'error');--> statement-breakpoint
ALTER TYPE "public"."settings_change_entity" ADD VALUE 'agent_access';--> statement-breakpoint
CREATE TABLE "agent_token" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"community_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"label" text NOT NULL,
	"token_hash" text NOT NULL,
	"prefix" text NOT NULL,
	"scopes" text[] NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	"acknowledged_notice_version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_token_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "mcp_call_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"tool" text NOT NULL,
	"is_write" boolean DEFAULT false NOT NULL,
	"outcome" "mcp_call_outcome" NOT NULL,
	"summary" jsonb,
	"idempotency_key" text,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "community" ADD COLUMN "agent_access" "agent_access" DEFAULT 'off' NOT NULL;--> statement-breakpoint
ALTER TABLE "community" ADD COLUMN "agent_areas" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "community" ADD COLUMN "agent_notice" text;--> statement-breakpoint
ALTER TABLE "community" ADD COLUMN "agent_notice_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "community" ADD COLUMN "agent_notice_required_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_token" ADD CONSTRAINT "agent_token_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."community"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_token" ADD CONSTRAINT "agent_token_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_call_log" ADD CONSTRAINT "mcp_call_log_token_id_agent_token_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."agent_token"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_call_log" ADD CONSTRAINT "mcp_call_log_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_call_log_token_created_idx" ON "mcp_call_log" USING btree ("token_id","created_at");