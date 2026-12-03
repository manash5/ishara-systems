import type { RequestUser } from "./profile.types";

// `req.user` is set by authorizedMiddleware (middleware/auth.middleware.ts).
declare global {
  namespace Express {
    interface Request {
      user?: RequestUser;
    }
  }
}

export {};
