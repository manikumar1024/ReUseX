import multer from 'multer';
import { Request } from 'express';
import { createError } from './errorHandler';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const fileFilter = (_req: Request, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  if (ALLOWED_MIME_TYPES.has(file.mimetype)) {
    cb(null, true);
  } else {
    cb(createError('Only JPEG, PNG, WebP, or GIF images are allowed.', 400, 'INVALID_FILE_TYPE'));
  }
};

// Store in memory first so sharp can validate magic bytes and strip metadata before persisting
export const upload = multer({
  storage: multer.memoryStorage(),
  fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB max per file
    files: 5,
  },
});
