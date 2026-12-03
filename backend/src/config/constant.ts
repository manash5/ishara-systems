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
    /** Used for the auth calls the API makes for learners; falls back to the secret key. */
    SUPABASE_PUBLISHABLE_KEY: z.string().min(1).optional(),
    /** Only for projects still signing access tokens with the legacy HS256 secret (else JWKS is used). */
    SUPABASE_JWT_SECRET: z.string().min(1).optional(),
    /** Comma-separated allowed origins (the admin portal, e.g. http://localhost:5173). Unset = any. */
    CORS_ORIGIN: z.string().min(1).optional(),
    /**
     * "supabase": every protected request needs a Supabase access token of a live session (default).
     * "dev": every request acts for one shared demo learner (offline development only).
     */
    AUTH_MODE: z.enum(["dev", "supabase"]).default("supabase"),
    /** Requests per minute per IP to the credential / code endpoints under /auth. */
    AUTH_RATE_LIMIT: z.coerce.number().int().min(1).default(10),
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

/** Allowed CORS origins, or true (any) when CORS_ORIGIN is unset. */
export function corsOrigins(): string[] | true {
  if (!env.CORS_ORIGIN) return true;
  return env.CORS_ORIGIN.split(",").map((o) => o.trim()).filter(Boolean);
}
