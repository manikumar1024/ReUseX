import { Request, Response, NextFunction } from 'express';
import { z, ZodSchema } from 'zod';
import { createError } from './errorHandler';

export const UuidSchema = z.string().uuid('Invalid UUID identifier');

export function validateUuidParam(paramName = 'id') {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const raw = req.params[paramName];
    const parsed = UuidSchema.safeParse(raw);
    if (!parsed.success) {
      next(createError(`Invalid ${paramName} parameter`, 400, 'INVALID_ID'));
      return;
    }
    next();
  };
}

export function validateBody<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      next(parsed.error);
      return;
    }
    req.body = parsed.data;
    next();
  };
}

export function parsePagination(queryObj: Record<string, unknown>, maxLimit = 50) {
  const rawPage = Number(queryObj.page);
  const rawLimit = Number(queryObj.limit);
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const limit = Number.isInteger(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, maxLimit) : 20;
  const offset = (page - 1) * limit;
  return { page, limit, offset };
}
