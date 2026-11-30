CREATE TABLE "lesson_completions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"lesson_id" uuid NOT NULL,
	"client_event_id" uuid NOT NULL,
	"completed_at" timestamp with time zone NOT NULL,
	"mistakes" integer NOT NULL,
	"duration_seconds" integer NOT NULL,
	"accuracy" real NOT NULL,
	"xp_awarded" integer NOT NULL,
	"hearts_lost" integer NOT NULL,
	"streak_extended" boolean NOT NULL,
	"streak_days" integer NOT NULL,
	"hearts_after" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lesson_completions_clientEventId_unique" UNIQUE("client_event_id")
);
--> statement-breakpoint
ALTER TABLE "lesson_completions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lesson_completions" ADD CONSTRAINT "lesson_completions_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_completions" ADD CONSTRAINT "lesson_completions_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lesson_completions_user_idx" ON "lesson_completions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "lesson_completions_lesson_idx" ON "lesson_completions" USING btree ("lesson_id");