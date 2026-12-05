import { zodResolver } from '@hookform/resolvers/zod';
import { roleCreateSchema } from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field } from '@/components/common/form-field';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/features/auth/auth-context';
import { adminKeys } from '@/features/admin-queries';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import type { RoleDto } from '@/lib/types';

type FormValues = z.input<typeof roleCreateSchema>;
const BLANK = '__blank';

export function RoleCreateDialog({
  open,
  onOpenChange,
  roles,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  roles: RoleDto[];
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { session } = useAuth();
  const [copyFrom, setCopyFrom] = React.useState(BLANK);
  const form = useForm<FormValues>({
    resolver: zodResolver(roleCreateSchema),
    defaultValues: { name: '', description: '', audience: 'STAFF', permissions: [] },
  });
  const mine = new Set<string>(session?.user.permissions ?? []);
  const isOwner = session?.user.role.key === 'owner';

  const create = useMutation({
    mutationFn: (values: FormValues) => {
      const source = roles.find((r) => r.id === copyFrom);
      // Only copy permissions the current user may grant; the API rejects the rest anyway.
      const permissions = source ? source.permissions.filter((p) => isOwner || mine.has(p)) : [];
      return api<RoleDto>('/roles', {
        method: 'POST',
        body: { ...values, audience: source?.audience ?? 'STAFF', permissions },
      });
    },
    onSuccess: (role) => {
      void qc.invalidateQueries({ queryKey: adminKeys.roles });
      toast.success(t('roles.created', { name: role.name }));
      onOpenChange(false);
      form.reset();
      setCopyFrom(BLANK);
      void navigate(`/roles/${role.id}`);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'ROLE_NAME_TAKEN')
        form.setError('name', { message: err.message });
      else showApiError(err, form);
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('roles.add')}</DialogTitle>
          <DialogDescription>{t('roles.addDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="role-create"
          className="grid gap-4"
          noValidate
          onSubmit={form.handleSubmit((v) => create.mutate(v))}
        >
          <Field
            label={t('roles.fields.name')}
            htmlFor="r-name"
            error={form.formState.errors.name?.message}
            required
          >
            <Input placeholder={t('roles.namePlaceholder')} {...form.register('name')} />
          </Field>
          <Field
            label={t('roles.fields.description')}
            htmlFor="r-desc"
            error={form.formState.errors.description?.message}
          >
            <Textarea rows={2} {...form.register('description')} />
          </Field>
          <Field label={t('roles.copyFrom')} htmlFor="r-copy" hint={t('roles.copyFromHint')}>
            {(control) => (
              <Select value={copyFrom} onValueChange={setCopyFrom}>
                <SelectTrigger {...control}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={BLANK}>{t('roles.startBlank')}</SelectItem>
                  {roles.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="role-create" loading={create.isPending}>
            {t('roles.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
