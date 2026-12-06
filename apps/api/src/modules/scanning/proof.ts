import type { StopPhotoDto } from '@linenflow/shared';
import { signedFileUrl } from '../../lib/signed-url.js';
import type { AuthContext } from '../../middleware/authenticate.js';

/** Attachment entity type of hand-over photos taken at a delivery stop. */
export const STOP_PHOTO_ENTITY = 'delivery_stop';
/** Attachment entity type of a hand-over signature (linked from DeliveryStop.signatureAttachmentId). */
export const STOP_SIGNATURE_ENTITY = 'delivery_stop_signature';

export interface StopProof {
  signedAt: string | null;
  signatureUrl: string | null;
  photos: StopPhotoDto[];
}

/**
 * Signature and photo links for stops the caller is already allowed to see. Links are signed and
 * expire, so they can be used in <img> tags without a bearer token.
 */
export async function stopProofs(
  db: AuthContext['db'],
  stops: { id: string; signatureAttachmentId: string | null; signedAt: Date | null }[],
): Promise<Map<string, StopProof>> {
  const ids = stops.map((s) => s.id);
  const photos = ids.length
    ? await db.attachment.findMany({
        where: { entityType: STOP_PHOTO_ENTITY, entityId: { in: ids } },
        select: { id: true, entityId: true },
        orderBy: { createdAt: 'asc' },
      })
    : [];
  const out = new Map<string, StopProof>();
  for (const s of stops) {
    out.set(s.id, {
      signedAt: s.signedAt?.toISOString() ?? null,
      signatureUrl: s.signatureAttachmentId ? signedFileUrl(s.signatureAttachmentId) : null,
      photos: photos
        .filter((p) => p.entityId === s.id)
        .map((p) => ({ id: p.id, url: signedFileUrl(p.id) })),
    });
  }
  return out;
}
