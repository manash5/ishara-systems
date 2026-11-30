import type { RequestUser } from "./profile.types";

// `req.user` is set by the learner middleware (dev mode) and, later, by authorizedMiddleware.
declare global {
  namespace Express {
    interface Request {
      user?: RequestUser;
    }
  }
}

export {};
