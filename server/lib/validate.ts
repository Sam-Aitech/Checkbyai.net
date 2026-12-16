import type { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { ApiError } from "./apiError";

export function validateBody<T extends z.ZodTypeAny>(schema: T) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const first = result.error.issues[0];
      throw new ApiError(400, `${first.path.join(".")}: ${first.message}`);
    }
    req.body = result.data;
    next();
  };
}

export function validateQuery<T extends z.ZodTypeAny>(schema: T) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      const first = result.error.issues[0];
      throw new ApiError(400, `${first.path.join(".")}: ${first.message}`);
    }
    // Express 5: req.query is a getter on the prototype, so plain assignment throws.
    Object.defineProperty(req, "query", { value: result.data, writable: true, configurable: true, enumerable: true });
    next();
  };
}
