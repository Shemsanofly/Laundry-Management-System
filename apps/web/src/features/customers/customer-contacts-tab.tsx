import { zodResolver } from '@hookform/resolvers/zod';
import {
  contactInputSchema,
  type ContactDto,
  type ContactInput,
  type CustomerDto,
} from '@linenflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ContactIcon, MailIcon, PencilIcon, PhoneIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useConfirm } from '@/components/common/confirm-dialog';
import { Field } from '@/components/common/form-field';
import { EmptyState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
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
import { useAuth } from '@/features/auth/auth-context';
import { opsKeys } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { ToggleRow } from './form-bits';
import { emptyToNull } from './form-utils';

const emptyContact: ContactInput = {
  name: '',
  jobTitle: '',
  email: null,
  phone: null,
  isPrimary: false,
  receivesInvoices: false,
  smsOptIn: false,
  whatsappOptIn: false,
  locale: null,
};

function toForm(c: ContactDto): ContactInput {
  return {
    name: c.name,
    jobTitle: c.jobTitle ?? '',
    email: c.email,
    phone: c.phone,
    isPrimary: c.isPrimary,
    receivesInvoices: c.receivesInvoices,
    smsOptIn: c.smsOptIn,
    whatsappOptIn: c.whatsappOptIn,
    locale: c.locale === 'en' || c.locale === 'sw' ? c.locale : null,
  };
}

const DEFAULT_LOCALE = 'workspace';

export function CustomerContactsTab({ customer }: { customer: CustomerDto }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const editable = can('customers.edit');
  const [editing, setEditing] = React.useState<ContactDto | 'new' | null>(null);

  const remove = (c: ContactDto) =>
    confirm({
      title: t('customers.contacts.deleteTitle', { name: c.name }),
      destructive: true,
      confirmLabel: t('common.delete'),
      onConfirm: async () => {
        try {
          await api(`/customers/${customer.id}/contacts/${c.id}`, { method: 'DELETE' });
          void qc.invalidateQueries({ queryKey: opsKeys.customer(customer.id) });
          toast.success(t('customers.contacts.deleted', { name: c.name }));
        } catch (err) {
          showApiError(err);
          throw err;
        }
      },
    });

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">{t('customers.contacts.description')}</p>
        {editable && (
          <Button size="sm" onClick={() => setEditing('new')}>
            <PlusIcon /> {t('customers.contacts.add')}
          </Button>
        )}
      </div>
      {customer.contacts.length === 0 ? (
        <Card>
          <EmptyState
            icon={ContactIcon}
            title={t('customers.contacts.empty')}
            description={t('customers.contacts.emptyDescription')}
          />
        </Card>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {customer.contacts.map((c) => (
            <li key={c.id}>
              <Card className="h-full p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {c.name}
                      {c.isPrimary && (
                        <Badge variant="default">{t('customers.contacts.primary')}</Badge>
                      )}
                      {c.receivesInvoices && (
                        <Badge variant="info">{t('customers.contacts.invoices')}</Badge>
                      )}
                      {c.smsOptIn && (
                        <Badge variant="outline">{t('customers.contacts.smsBadge')}</Badge>
                      )}
                      {c.whatsappOptIn && (
                        <Badge variant="outline">{t('customers.contacts.whatsappBadge')}</Badge>
                      )}
                    </p>
                    {c.jobTitle && <p className="text-muted-foreground text-sm">{c.jobTitle}</p>}
                    <div className="text-muted-foreground mt-2 grid gap-1 text-sm">
                      {c.email && (
                        <a
                          href={`mailto:${c.email}`}
                          className="hover:text-foreground inline-flex items-center gap-1.5"
                        >
                          <MailIcon className="size-3.5" /> {c.email}
                        </a>
                      )}
                      {c.phone && (
                        <a
                          href={`tel:${c.phone}`}
                          className="hover:text-foreground inline-flex items-center gap-1.5"
                        >
                          <PhoneIcon className="size-3.5" /> {c.phone}
                        </a>
                      )}
                    </div>
                  </div>
                  {editable && (
                    <div className="flex shrink-0 gap-1">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('customers.contacts.editNamed', { name: c.name })}
                        onClick={() => setEditing(c)}
                      >
                        <PencilIcon />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('customers.contacts.deleteNamed', { name: c.name })}
                        onClick={() => remove(c)}
                      >
                        <Trash2Icon />
                      </Button>
                    </div>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <ContactDialog
          customerId={customer.id}
          contact={editing}
          onClose={() => setEditing(null)}
        />
      )}
      {dialog}
    </>
  );
}

function ContactDialog({
  customerId,
  contact,
  onClose,
}: {
  customerId: string;
  contact: ContactDto | 'new' | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const form = useForm<ContactInput>({
    resolver: zodResolver(contactInputSchema),
    defaultValues: emptyContact,
  });
  const { errors } = form.formState;

  React.useEffect(() => {
    if (contact) form.reset(contact === 'new' ? emptyContact : toForm(contact));
  }, [contact, form]);

  const save = useMutation({
    mutationFn: (values: ContactInput) =>
      contact && contact !== 'new'
        ? api<ContactDto>(`/customers/${customerId}/contacts/${contact.id}`, {
            method: 'PATCH',
            body: values,
          })
        : api<ContactDto>(`/customers/${customerId}/contacts`, { method: 'POST', body: values }),
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: opsKeys.customer(customerId) });
      toast.success(t('customers.contacts.saved', { name: saved.name }));
      onClose();
    },
    onError: (err) => showApiError(err, form),
  });

  return (
    <Dialog open={Boolean(contact)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {contact === 'new' ? t('customers.contacts.add') : t('customers.contacts.edit')}
          </DialogTitle>
          <DialogDescription>{t('customers.contacts.dialogDescription')}</DialogDescription>
        </DialogHeader>
        <form
          id="contact-form"
          noValidate
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={form.handleSubmit((v) => save.mutate(v))}
        >
          <Field
            label={t('customers.contacts.fields.name')}
            htmlFor="ct-name"
            error={errors.name?.message}
            required
          >
            <Input autoComplete="off" {...form.register('name')} />
          </Field>
          <Field
            label={t('customers.contacts.fields.jobTitle')}
            htmlFor="ct-job"
            error={errors.jobTitle?.message}
          >
            <Input {...form.register('jobTitle')} />
          </Field>
          <Field
            label={t('customers.contacts.fields.email')}
            htmlFor="ct-email"
            error={errors.email?.message}
          >
            <Input type="email" {...form.register('email', { setValueAs: emptyToNull })} />
          </Field>
          <Field
            label={t('customers.contacts.fields.phone')}
            htmlFor="ct-phone"
            error={errors.phone?.message}
          >
            <Input type="tel" {...form.register('phone', { setValueAs: emptyToNull })} />
          </Field>
          <ToggleRow
            control={form.control}
            name="isPrimary"
            label={t('customers.contacts.fields.isPrimary')}
            className="sm:col-span-2"
          />
          <ToggleRow
            control={form.control}
            name="receivesInvoices"
            label={t('customers.contacts.fields.receivesInvoices')}
            hint={t('customers.contacts.receivesInvoicesHint')}
            className="sm:col-span-2"
          />
          <fieldset className="grid gap-3 sm:col-span-2">
            <legend className="mb-1 text-sm font-medium">
              {t('customers.contacts.messages.title')}
            </legend>
            <p className="text-muted-foreground text-xs">
              {t('customers.contacts.messages.consentWording')}
            </p>
            <ToggleRow
              control={form.control}
              name="smsOptIn"
              label={t('customers.contacts.fields.smsOptIn')}
              hint={t('customers.contacts.messages.smsHint')}
            />
            <ToggleRow
              control={form.control}
              name="whatsappOptIn"
              label={t('customers.contacts.fields.whatsappOptIn')}
              hint={t('customers.contacts.messages.whatsappHint')}
            />
            <Field
              label={t('customers.contacts.fields.locale')}
              htmlFor="ct-locale"
              error={errors.locale?.message}
            >
              <Controller
                control={form.control}
                name="locale"
                render={({ field }) => (
                  <Select
                    value={field.value ?? DEFAULT_LOCALE}
                    onValueChange={(v) => field.onChange(v === DEFAULT_LOCALE ? null : v)}
                  >
                    <SelectTrigger id="ct-locale">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={DEFAULT_LOCALE}>
                        {t('customers.contacts.messages.workspaceLanguage')}
                      </SelectItem>
                      <SelectItem value="en">{t('messaging.languages.en')}</SelectItem>
                      <SelectItem value="sw">{t('messaging.languages.sw')}</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
            </Field>
            {contact && contact !== 'new' && contact.consentRecordedAt && (
              <p className="text-muted-foreground text-xs">
                {t('customers.contacts.messages.recordedAt', {
                  date: f.dateTime(contact.consentRecordedAt),
                })}
              </p>
            )}
          </fieldset>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="contact-form" loading={save.isPending}>
            {t('common.saveChanges')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
