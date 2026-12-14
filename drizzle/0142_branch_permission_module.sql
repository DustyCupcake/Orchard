CREATE TABLE "branch_permission_module" (
	"community_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"module_key" "permission_grant_module" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "branch_permission_module_community_id_branch_id_module_key_pk" PRIMARY KEY("community_id","branch_id","module_key")
);
--> statement-breakpoint
ALTER TABLE "branch_permission_module" ADD CONSTRAINT "branch_permission_module_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."community"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_permission_module" ADD CONSTRAINT "branch_permission_module_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE cascade ON UPDATE no action;