ALTER TABLE "task" ADD COLUMN "created_via_token_id" uuid;--> statement-breakpoint
ALTER TABLE "settings_change" ADD COLUMN "via_token_id" uuid;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_created_via_token_id_agent_token_id_fk" FOREIGN KEY ("created_via_token_id") REFERENCES "public"."agent_token"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings_change" ADD CONSTRAINT "settings_change_via_token_id_agent_token_id_fk" FOREIGN KEY ("via_token_id") REFERENCES "public"."agent_token"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_call_log_token_idempotency_uidx" ON "mcp_call_log" USING btree ("token_id","idempotency_key") WHERE "mcp_call_log"."idempotency_key" is not null;
