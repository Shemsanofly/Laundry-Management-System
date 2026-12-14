import { usePaymentCollectionAvailable } from '@/features/payment-collection/queries';
import type { NavConditions } from './nav';

/** Workspace conditions that decide whether some menu items appear (see NavItem.when). */
export function useNavConditions(): NavConditions {
  return { paymentCollection: usePaymentCollectionAvailable() };
}
