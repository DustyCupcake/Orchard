CREATE TABLE "duty_look" (
	"task_id" uuid NOT NULL,
	"duty" text NOT NULL,
	"looked_at" timestamp with time zone,
	"told_at" timestamp with time zone,
	CONSTRAINT "duty_look_task_id_duty_pk" PRIMARY KEY("task_id","duty")
);
--> statement-breakpoint
ALTER TABLE "community" ADD COLUMN "duties_counted_from" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "attention_reason" jsonb;--> statement-breakpoint
ALTER TABLE "placement" ADD COLUMN "pending_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "duty_look" ADD CONSTRAINT "duty_look_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;