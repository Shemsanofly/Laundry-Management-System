/** Form value helpers shared by the customer and catalog screens. */
import type { CustomerDto, CustomerInput } from '@linenflow/shared';

/** Turns an empty text input into `null` for optional nullable fields. */
export const emptyToNull = (v: unknown) => (v === '' || v === undefined ? null : v);

export type CustomerFormValues = CustomerInput;

export const emptyCustomer: CustomerFormValues = {
  code: '',
  name: '',
  type: 'HOTEL',
  email: null,
  phone: null,
  tin: '',
  vrn: '',
  billingAddress: '',
  city: '',
  currency: 'TZS',
  paymentTermsDays: 30,
  creditLimit: null,
  notes: '',
  isActive: true,
};

export function customerToForm(c: CustomerDto): CustomerFormValues {
  return {
    code: c.code,
    name: c.name,
    type: c.type,
    email: c.email,
    phone: c.phone,
    tin: c.tin ?? '',
    vrn: c.vrn ?? '',
    billingAddress: c.billingAddress ?? '',
    city: c.city ?? '',
    currency: c.currency as CustomerFormValues['currency'],
    paymentTermsDays: c.paymentTermsDays,
    creditLimit: c.creditLimit,
    notes: c.notes ?? '',
    isActive: c.isActive,
  };
}
