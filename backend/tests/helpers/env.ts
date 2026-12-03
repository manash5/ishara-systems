// Runs before every test file (jest setupFiles), i.e. before config/constant.ts reads the environment.
// dotenv never overrides existing variables, so the real .env.local is not used in tests.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgres://test:test@localhost:5432/test";
process.env.SUPABASE_URL = "https://test.supabase.co";
process.env.SUPABASE_SECRET_KEY = "sb_secret_test_not_a_real_key";
process.env.AUTH_MODE = "supabase";
process.env.AUTH_RATE_LIMIT = "1000";
