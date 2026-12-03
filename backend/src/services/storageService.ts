import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { v4 as uuidv4 } from 'uuid';
import { getConfig } from '../config/env';
import { createError } from '../middleware/errorHandler';

const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif']);

export interface StoredImageResult {
  url: string;
  provider: 'cloudinary' | 'local';
}

export async function sanitizeImageBuffer(buffer: Buffer): Promise<{
  sanitizedBuffer: Buffer;
  format: 'webp';
}> {
  try {
    const image = sharp(buffer, { failOn: 'error', limitInputPixels: 25_000_000 });
    const meta = await image.metadata();
    if (!meta.format || !ALLOWED_FORMATS.has(meta.format)) {
      throw createError('Unsupported or corrupted image file.', 400, 'INVALID_IMAGE_CONTENT');
    }

    // Re-encode to WebP, strip EXIF/ICC metadata, and cap dimensions to 1600px
    const sanitizedBuffer = await image
      .rotate()
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 84 })
      .toBuffer();

    return { sanitizedBuffer, format: 'webp' };
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode) throw err;
    throw createError('Invalid or corrupted image file.', 400, 'INVALID_IMAGE_CONTENT');
  }
}

async function uploadToCloudinary(buffer: Buffer, folder = 'reusex/resources'): Promise<string> {
  const cfg = getConfig();
  if (!cfg.cloudinaryCloudName || !cfg.cloudinaryApiKey || !cfg.cloudinaryApiSecret) {
    throw new Error('Cloudinary is not configured');
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const publicId = uuidv4();
  const signatureBase = `folder=${folder}&public_id=${publicId}&timestamp=${timestamp}${cfg.cloudinaryApiSecret}`;
  const signature = crypto.createHash('sha1').update(signatureBase).digest('hex');

  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buffer)], { type: 'image/webp' }), `${publicId}.webp`);
  form.append('api_key', cfg.cloudinaryApiKey);
  form.append('timestamp', String(timestamp));
  form.append('folder', folder);
  form.append('public_id', publicId);
  form.append('signature', signature);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const resp = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudinaryCloudName)}/image/upload`,
      { method: 'POST', body: form, signal: controller.signal }
    );
    if (!resp.ok) {
      throw createError('Image storage service returned an error.', 502, 'STORAGE_UPLOAD_FAILED');
    }
    const json = (await resp.json()) as { secure_url?: string };
    if (!json.secure_url) {
      throw createError('Image storage did not return a URL.', 502, 'STORAGE_UPLOAD_FAILED');
    }
    return json.secure_url;
  } finally {
    clearTimeout(timer);
  }
}

export async function saveValidatedImage(rawBuffer: Buffer): Promise<StoredImageResult> {
  const cfg = getConfig();
  const { sanitizedBuffer } = await sanitizeImageBuffer(rawBuffer);

  if (cfg.cloudinaryCloudName && cfg.cloudinaryApiKey && cfg.cloudinaryApiSecret) {
    const url = await uploadToCloudinary(sanitizedBuffer);
    return { url, provider: 'cloudinary' };
  }

  const uploadDir = path.resolve(process.cwd(), cfg.uploadDir);
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
  const filename = `${uuidv4()}.webp`;
  fs.writeFileSync(path.join(uploadDir, filename), sanitizedBuffer);
  return { url: `/uploads/${filename}`, provider: 'local' };
}
