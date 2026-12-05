import type { ErrorRequestHandler, RequestHandler } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { Prisma } from '../lib/prisma.js';

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({
    error: {
      code: 'ROUTE_NOT_FOUND',
      message: `No route for ${req.method} ${req.path}`,
      requestId: req.requestId,
    },
  });
};

function toAppError(err: unknown): AppError | null {
  if (err instanceof AppError) return err;
  if (err instanceof ZodError) {
    return new AppError(
      422,
      'VALIDATION_ERROR',
      'Some fields are invalid',
      err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE')
      return new AppError(413, 'FILE_TOO_LARGE', 'The file is too large');
    return new AppError(400, 'UPLOAD_ERROR', 'The upload could not be processed');
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2025') return new AppError(404, 'NOT_FOUND', 'Resource not found');
    if (err.code === 'P2002')
      return new AppError(409, 'CONFLICT', 'A record with these details already exists');
    if (err.code === 'P2003')
      return new AppError(409, 'IN_USE', 'This record is referenced by other records');
  }
  const e = err as { type?: string; status?: number };
  if (e?.type === 'entity.parse.failed')
    return new AppError(400, 'INVALID_JSON', 'Malformed JSON body');
  if (e?.type === 'entity.too.large')
    return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
  return null;
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const appError = toAppError(err);
  if (!appError) {
    logger.error({ err, requestId: req.requestId, path: req.path }, 'unhandled error');
  } else if (appError.status >= 500) {
    logger.error({ err, requestId: req.requestId }, appError.message);
  }
  if (res.headersSent) return;
  const status = appError?.status ?? 500;
  res.status(status).json({
    error: {
      code: appError?.code ?? 'INTERNAL_ERROR',
      message: appError?.message ?? 'Something went wrong on our side. Please try again.',
      requestId: req.requestId,
      ...(appError?.details ? { details: appError.details } : {}),
    },
  });
};
