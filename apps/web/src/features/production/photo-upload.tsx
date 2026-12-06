import type { InspectionDto } from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ImagePlusIcon } from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { showApiError } from '@/lib/form-errors';
import { prodKeys } from './queries';
import { MAX_PHOTOS, PHOTO_TYPES, photoProblem, uploadInspectionPhoto } from './utils';

/** "Add photo" button for an existing inspection. */
export function AddPhotoButton({ inspection }: { inspection: InspectionDto }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const input = React.useRef<HTMLInputElement>(null);
  const upload = useMutation({
    mutationFn: (file: File) => uploadInspectionPhoto(inspection.id, file),
    onSuccess: (i) => {
      qc.setQueryData(prodKeys.inspection(i.id), i);
      void qc.invalidateQueries({ queryKey: prodKeys.inspections });
      toast.success(t('quality.photos.added'));
    },
    onError: (err) => showApiError(err),
  });
  const full = inspection.photos.length >= MAX_PHOTOS;

  const pick = (file: File | undefined) => {
    if (!file) return;
    const problem = photoProblem(file);
    if (problem) {
      toast.error(t(`quality.photos.${problem}`));
      return;
    }
    upload.mutate(file);
  };

  return (
    <>
      <input
        ref={input}
        type="file"
        accept={PHOTO_TYPES.join(',')}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <Button
        variant="outline"
        size="sm"
        disabled={full}
        loading={upload.isPending}
        onClick={() => input.current?.click()}
      >
        <ImagePlusIcon /> {t('quality.photos.add')}
      </Button>
      {full && (
        <span className="text-muted-foreground text-xs">
          {t('quality.photos.limit', { count: MAX_PHOTOS })}
        </span>
      )}
    </>
  );
}
