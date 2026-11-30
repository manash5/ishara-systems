import { config } from "dotenv";
import { z } from "zod";

// .env.local wins over .env; real environment variables win over both.
config({ path: [".env.local", ".env"], quiet: true });

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z.url("DATABASE_URL must be a valid Postgres connection URL"),
    SUPABASE_URL: z.url("SUPABASE_URL must be a valid URL"),
    SUPABASE_SECRET_KEY: z.string().min(1, "SUPABASE_SECRET_KEY is required"),
    CORS_ORIGIN: z.string().min(1).optional(),
    // Until real auth exists every learner request is the one demo learner ("dev").
    AUTH_MODE: z.enum(["dev"]).default("dev"),
  })
  .refine((e) => !(e.NODE_ENV === "production" && e.AUTH_MODE === "dev"), {
    path: ["AUTH_MODE"],
    message: "AUTH_MODE=dev (one shared demo learner) must never run in production",
  });

export type Env = z.infer<typeof EnvSchema>;

function loadEnv(): Env {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error("Invalid environment configuration:");
    for (const issue of parsed.error.issues) {
      console.error(`  - ${issue.path.join(".")}: ${issue.message}`);
    }
    process.exit(1);
  }
  return parsed.data;
}

export const env = loadEnv();
