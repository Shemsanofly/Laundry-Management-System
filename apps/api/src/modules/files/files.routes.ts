import { z } from 'zod';
import { fileStorage } from '../../integrations/storage/storage.js';
import { ApiRouter } from '../../lib/api-router.js';
import { AppError, notFound } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { verifyFileSignature } from '../../lib/signed-url.js';

const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export const filesRouter = new ApiRouter('/files', 'Files').publicRoute({
  method: 'get',
  path: '/:id/content',
  summary: 'Download a file using a signed URL',
  description: 'Signed URLs are issued by the API inside authorised responses (e.g. logoUrl).',
  params: z.object({ id: z.string().min(1).max(40) }),
  query: z.object({ exp: z.coerce.number().int(), sig: z.string().min(10).max(100) }),
  handler: async ({ res, params, query }) => {
    if (!verifyFileSignature(params.id, query.exp, query.sig)) {
      throw new AppError(403, 'INVALID_SIGNATURE', 'This link is invalid or has expired');
    }
    const file = await prisma.attachment.findUnique({ where: { id: params.id } });
    if (!file) throw notFound('File');
    const inline = INLINE_TYPES.has(file.mimeType);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.sizeBytes));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(file.fileName)}"`,
    );
    await new Promise<void>((resolve, reject) => {
      const stream = fileStorage().read(file.storageKey);
      stream.on('error', (err) => {
        logger.error({ err, attachmentId: file.id }, 'file read failed');
        if (!res.headersSent) reject(notFound('File'));
        else res.destroy(err);
      });
      stream.on('end', () => resolve());
      stream.pipe(res);
    });
  },
});
