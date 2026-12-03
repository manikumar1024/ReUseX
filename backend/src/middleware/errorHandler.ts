import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';

export interface AppError extends Error {
  statusCode?: number;
  code?: string;
  details?: unknown;
  isOperational?: boolean;
}

export const errorHandler = (
  err: AppError,
  _req: Request,
  res: Response,
  _next: NextFunction
): void => {
  const isProduction = process.env.NODE_ENV === 'production';

  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'Validation failed',
      code: 'VALIDATION_ERROR',
      details: err.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
    return;
  }

  // Handle Multer upload errors gracefully
  if (err.name === 'MulterError') {
    res.status(400).json({
      error: err.message || 'File upload failed',
      code: 'UPLOAD_ERROR',
    });
    return;
  }

  // Handle malformed JSON payloads
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({
      error: 'Invalid JSON request body',
      code: 'INVALID_JSON',
    });
    return;
  }

  // Handle Postgres constraint/format errors cleanly without leaking internal SQL details
  const pgCode = (err as { code?: string }).code;
  if (pgCode === '22P02') {
    res.status(400).json({ error: 'Invalid identifier format', code: 'INVALID_ID' });
    return;
  }
  if (pgCode === '23505') {
    res.status(409).json({ error: 'Duplicate record conflict', code: 'CONFLICT' });
    return;
  }
  if (pgCode === '23503') {
    res.status(400).json({ error: 'Referenced record does not exist', code: 'FOREIGN_KEY_VIOLATION' });
    return;
  }
  if (pgCode === '23514') {
    res.status(400).json({ error: 'Value violates data constraints', code: 'CHECK_VIOLATION' });
    return;
  }

  const statusCode = err.statusCode || 500;
  if (statusCode >= 500) {
    console.error('Unhandled server error:', {
      message: err.message,
      code: err.code,
      ...(isProduction ? {} : { stack: err.stack }),
    });
  }

  res.status(statusCode).json({
    error: isProduction && statusCode >= 500
      ? 'An unexpected error occurred. Please try again.'
      : err.message || 'Unknown error',
    code: err.code || (statusCode >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR'),
    ...(err.details ? { details: err.details } : {}),
  });
};

export const createError = (
  message: string,
  statusCode: number,
  code?: string,
  details?: unknown
): AppError => {
  const err: AppError = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  err.details = details;
  err.isOperational = true;
  return err;
};

export const asyncHandler = (
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
) => {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};
