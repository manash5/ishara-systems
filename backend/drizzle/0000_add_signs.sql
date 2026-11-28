CREATE TYPE "public"."letter_group" AS ENUM('vowel', 'ka_varga', 'cha_varga', 'tta_varga', 'ta_varga', 'pa_varga', 'ya_va', 'sha_ha', 'conjunct');--> statement-breakpoint
CREATE TYPE "public"."media_source" AS ENUM('nsl23', 'self_recorded', 'ndfn_licensed');--> statement-breakpoint
CREATE TYPE "public"."recognition_method" AS ENUM('classifier', 'dtw', 'none');--> statement-breakpoint
CREATE TYPE "public"."sign_category" AS ENUM('vowel', 'consonant', 'greeting', 'etiquette');--> statement-breakpoint
CREATE TYPE "public"."sign_kind" AS ENUM('letter', 'word');--> statement-breakpoint
CREATE TYPE "public"."verification_status" AS ENUM('placeholder', 'checked_against_ndfn', 'deaf_reviewed');--> statement-breakpoint
CREATE TABLE "signs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"kind" "sign_kind" NOT NULL,
	"category" "sign_category" NOT NULL,
	"letter_group" "letter_group",
	"glyph" text,
	"meaning_en" text NOT NULL,
	"meaning_ne" text,
	"how_to" text,
	"animation_path" text,
	"poster_path" text,
	"video_path" text,
	"recognition_method" "recognition_method" DEFAULT 'none' NOT NULL,
	"recognition_key" text,
	"source" "media_source" NOT NULL,
	"attribution" text,
	"verification" "verification_status" DEFAULT 'placeholder' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_published" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signs_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "signs" ENABLE ROW LEVEL SECURITY;