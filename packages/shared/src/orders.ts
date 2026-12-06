/**
 * Laundry order workflow. The API validates every status change against this table; the web app
 * uses it to offer only the moves that are allowed.
 */

export const ORDER_STATUSES = [
  'SCHEDULED_COLLECTION',
  'COLLECTED',
  'RECEIVED',
  'COUNTED_SORTED',
  'WASHING',
  'DRYING',
  'IRONING',
  'QUALITY_CONTROL',
  'REWASH_REQUIRED',
  'PACKING',
  'READY_FOR_DELIVERY',
  'OUT_FOR_DELIVERY',
  'PARTIALLY_DELIVERED',
  'DELIVERED',
  'COMPLETED',
  'ON_HOLD',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_PRIORITIES = ['NORMAL', 'HIGH', 'URGENT'] as const;
export type OrderPriority = (typeof ORDER_PRIORITIES)[number];

/** Forward moves of the normal workflow. ON_HOLD and CANCELLED are handled separately. */
export const ORDER_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  SCHEDULED_COLLECTION: ['COLLECTED'],
  COLLECTED: ['RECEIVED'],
  RECEIVED: ['COUNTED_SORTED'],
  COUNTED_SORTED: ['WASHING'],
  WASHING: ['DRYING'],
  // Not every item is ironed (towels, for instance), so drying can go straight to inspection.
  DRYING: ['IRONING', 'QUALITY_CONTROL'],
  IRONING: ['QUALITY_CONTROL'],
  QUALITY_CONTROL: ['PACKING', 'REWASH_REQUIRED'],
  REWASH_REQUIRED: ['WASHING'],
  PACKING: ['READY_FOR_DELIVERY'],
  // DELIVERED directly = the customer collected the linen at the counter.
  READY_FOR_DELIVERY: ['OUT_FOR_DELIVERY', 'DELIVERED'],
  // Back to READY_FOR_DELIVERY when a delivery attempt fails.
  OUT_FOR_DELIVERY: ['DELIVERED', 'PARTIALLY_DELIVERED', 'READY_FOR_DELIVERY'],
  PARTIALLY_DELIVERED: ['OUT_FOR_DELIVERY', 'DELIVERED'],
  DELIVERED: ['COMPLETED'],
  COMPLETED: [],
  ON_HOLD: [],
  CANCELLED: [],
};

/** States an order can be put on hold from. */
export const HOLDABLE_STATUSES: readonly OrderStatus[] = ORDER_STATUSES.filter(
  (s) => !['DELIVERED', 'COMPLETED', 'ON_HOLD', 'CANCELLED'].includes(s),
);

/** Before processing starts anyone with `orders.edit` may cancel; afterwards `orders.approve`. */
export const FREELY_CANCELLABLE_STATUSES: readonly OrderStatus[] = [
  'SCHEDULED_COLLECTION',
  'COLLECTED',
  'RECEIVED',
  'COUNTED_SORTED',
];
export const CANCELLABLE_STATUSES: readonly OrderStatus[] = HOLDABLE_STATUSES;

/** Items (services, quantities) can be changed until washing starts. */
export const ITEM_EDITABLE_STATUSES: readonly OrderStatus[] = FREELY_CANCELLABLE_STATUSES;

export const TERMINAL_STATUSES: readonly OrderStatus[] = ['COMPLETED', 'CANCELLED'];

/** Statuses that can be invoiced (linen is back with the customer). */
export const INVOICEABLE_STATUSES: readonly OrderStatus[] = ['DELIVERED', 'COMPLETED'];

export const COUNT_CHECKPOINTS = ['COLLECTED', 'RECEIVED', 'DELIVERED'] as const;
export type CountCheckpoint = (typeof COUNT_CHECKPOINTS)[number];

/** Moving into these states requires a count of every item at the given checkpoint. */
export const COUNT_REQUIRED_FOR: Partial<Record<OrderStatus, CountCheckpoint>> = {
  COLLECTED: 'COLLECTED',
  RECEIVED: 'RECEIVED',
  PARTIALLY_DELIVERED: 'DELIVERED',
  DELIVERED: 'DELIVERED',
};

/** Statuses at or after which a checkpoint count exists and may be corrected. */
export const CHECKPOINT_REACHED: Record<CountCheckpoint, readonly OrderStatus[]> = {
  COLLECTED: ORDER_STATUSES.filter((s) => !['SCHEDULED_COLLECTION', 'CANCELLED'].includes(s)),
  RECEIVED: ORDER_STATUSES.filter(
    (s) => !['SCHEDULED_COLLECTION', 'COLLECTED', 'CANCELLED'].includes(s),
  ),
  DELIVERED: ['PARTIALLY_DELIVERED', 'DELIVERED', 'COMPLETED'],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

/** Board lanes: the workflow grouped into the stages people talk about on the floor. */
export const ORDER_LANES = [
  { key: 'collection', statuses: ['SCHEDULED_COLLECTION', 'COLLECTED'] },
  { key: 'intake', statuses: ['RECEIVED', 'COUNTED_SORTED'] },
  { key: 'processing', statuses: ['WASHING', 'DRYING', 'IRONING'] },
  { key: 'finishing', statuses: ['QUALITY_CONTROL', 'REWASH_REQUIRED', 'PACKING'] },
  { key: 'dispatch', statuses: ['READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'PARTIALLY_DELIVERED'] },
  { key: 'delivered', statuses: ['DELIVERED'] },
] as const satisfies readonly { key: string; statuses: readonly OrderStatus[] }[];
export type OrderLaneKey = (typeof ORDER_LANES)[number]['key'];

/** Orders still in the laundry's hands (used for "open orders" counts and the board). */
export const OPEN_STATUSES: readonly OrderStatus[] = ORDER_STATUSES.filter(
  (s) => !['DELIVERED', 'COMPLETED', 'CANCELLED'].includes(s),
);
