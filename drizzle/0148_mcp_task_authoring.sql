ALTER TABLE "task" ADD COLUMN "created_via_token_id" uuid;--> statement-breakpoint
ALTER TABLE "settings_change" ADD COLUMN "via_token_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_token" ADD COLUMN "authoring_notice_pending" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_created_via_token_id_agent_token_id_fk" FOREIGN KEY ("created_via_token_id") REFERENCES "public"."agent_token"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings_change" ADD CONSTRAINT "settings_change_via_token_id_agent_token_id_fk" FOREIGN KEY ("via_token_id") REFERENCES "public"."agent_token"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_call_log_token_idempotency_uidx" ON "mcp_call_log" USING btree ("token_id","idempotency_key") WHERE "mcp_call_log"."idempotency_key" is not null;--> statement-breakpoint
-- Q7 (docs/plans/mcp-interface-plan.md §10): a token that could already write in
-- Tasks gains task creation and editing with this slice, so its member is owed one
-- notice. Only the connections that exist now and are still usable; a token made
-- after this migration was made with the new wording in front of its member.
UPDATE "agent_token" SET "authoring_notice_pending" = true WHERE 'tasks:write' = ANY("scopes") AND "revoked_at" IS NULL AND "expires_at" > now();
