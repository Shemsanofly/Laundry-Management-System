import { randomUUID } from 'node:crypto';
import { fileTypeFromBuffer } from 'file-type';
import { fileStorage } from '../../integrations/storage/storage.js';
import { sha256 } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import type { TenantTx } from '../../lib/tenant-db.js';

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg' };

export interface DecodedImage {
  buffer: Buffer;
  mime: string;
  ext: string;
}

/**
 * Decodes a base64 image data URL and checks the real file type (magic bytes, never the declared
 * type) and the decoded size.
 */
export async function decodeImage(
  dataUrl: string,
  allowed: string[],
  maxBytes: number,
  code: 'SIGNATURE_INVALID' | 'PHOTO_INVALID',
): Promise<DecodedImage> {
  const comma = dataUrl.indexOf(',');
  const buffer = Buffer.from(dataUrl.slice(comma + 1), 'base64');
  if (buffer.length > maxBytes) {
    throw new AppError(
      413,
      'FILE_TOO_LARGE',
      `Images must be ${Math.round(maxBytes / 1000)} KB or smaller`,
    );
  }
  const detected = buffer.length ? await fileTypeFromBuffer(buffer) : undefined;
  if (!detected || !allowed.includes(detected.mime)) {
    throw new AppError(
      415,
      code,
      code === 'SIGNATURE_INVALID'
        ? 'The signature is not a valid PNG image'
        : 'Photos must be PNG or JPEG images',
    );
  }
  return { buffer, mime: detected.mime, ext: EXT[detected.mime]! };
}

/**
 * Writes images to storage before the database transaction; `attach` then creates their
 * attachment rows inside it, and `discard` removes the files if the transaction fails.
 */
export async function stageImages(tenantId: string, folder: string, images: DecodedImage[]) {
  const staged: (DecodedImage & { key: string })[] = [];
  for (const img of images) {
    const key = `${tenantId}/${folder}/${randomUUID()}.${img.ext}`;
    await fileStorage().put(key, img.buffer);
    staged.push({ ...img, key });
  }
  return {
    async attach(
      tx: TenantTx,
      data: { tenantId: string; entityType: string; entityId: string; uploadedById: string },
      fileName: (index: number, ext: string) => string,
    ) {
      const ids: string[] = [];
      for (const [i, img] of staged.entries()) {
        const a = await tx.attachment.create({
          data: {
            ...data,
            fileName: fileName(i, img.ext),
            mimeType: img.mime,
            sizeBytes: img.buffer.length,
            storageKey: img.key,
            sha256: sha256(img.buffer),
          },
          select: { id: true },
        });
        ids.push(a.id);
      }
      return ids;
    },
    async discard() {
      await Promise.all(
        staged.map((s) =>
          fileStorage()
            .remove(s.key)
            .catch(() => undefined),
        ),
      );
    },
  };
}
