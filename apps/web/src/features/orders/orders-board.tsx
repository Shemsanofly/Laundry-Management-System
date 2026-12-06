import {
  COUNT_REQUIRED_FOR,
  ORDER_LANES,
  ORDER_TRANSITIONS,
  type OrderStatus,
  type OrderSummaryDto,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import {
  AlertTriangleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  PauseCircleIcon,
  ZapIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/auth-context';
import { OrderStatusBadge, PriorityBadge } from '@/features/ops/badges';
import { invalidateOperations, opsKeys } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { handleOrderError, quickMoves } from './order-helpers';

interface Lane {
  key: string;
  label: string;
  statuses: readonly OrderStatus[];
}

export function OrdersBoard({ branchId, focusLane }: { branchId?: string; focusLane?: string }) {
  const { t } = useTranslation();
  const laneRefs = React.useRef(new Map<string, HTMLElement>());
  const board = useQuery({
    queryKey: [...opsKeys.orders, 'board', { branchId }],
    queryFn: () =>
      api<{ data: OrderSummaryDto[]; truncated: boolean }>('/orders/board', {
        query: { branchId },
      }),
    refetchInterval: 60_000,
  });

  // The board shows open work: delivered orders live in the list.
  const lanes: Lane[] = [
    ...ORDER_LANES.filter((l) => l.key !== 'delivered').map((l) => ({
      key: l.key,
      label: t(`orderLane.${l.key}`),
      statuses: l.statuses,
    })),
    { key: 'hold', label: t('orderStatus.ON_HOLD'), statuses: ['ON_HOLD'] as const },
  ];

  // Bring the requested lane into view once the cards are loaded (e.g. from a dashboard link).
  const loaded = Boolean(board.data);
  React.useEffect(() => {
    if (loaded && focusLane)
      laneRefs.current.get(focusLane)?.scrollIntoView({ inline: 'start', block: 'nearest' });
  }, [loaded, focusLane]);

  if (board.isError)
    return (
      <ErrorState
        error={board.error}
        onRetry={() => void board.refetch()}
        className="bg-card rounded-xl border"
      />
    );

  return (
    <div className="grid gap-3">
      {board.data?.truncated && (
        <p className="text-muted-foreground text-sm" role="status">
          {t('orders.board.truncated')}
        </p>
      )}
      <div
        className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-3 sm:mx-0 sm:px-0"
        role="list"
        aria-label={t('orders.board.label')}
      >
        {lanes.map((lane) => {
          const cards = board.data?.data.filter((o) => lane.statuses.includes(o.status)) ?? [];
          return (
            <section
              key={lane.key}
              ref={(el) => {
                if (el) laneRefs.current.set(lane.key, el);
                else laneRefs.current.delete(lane.key);
              }}
              role="listitem"
              aria-label={lane.label}
              className={cn(
                'bg-muted/40 flex w-72 shrink-0 snap-start flex-col rounded-xl border',
                focusLane === lane.key && 'border-primary ring-primary/20 ring-2',
              )}
            >
              <header className="flex items-center justify-between border-b px-3 py-2">
                <h2 className="text-sm font-semibold">{lane.label}</h2>
                <Badge variant="secondary" className="tabular">
                  {board.data ? cards.length : '…'}
                </Badge>
              </header>
              <ul className="flex max-h-[70vh] flex-col gap-2 overflow-y-auto p-2">
                {!board.data ? (
                  Array.from({ length: 3 }).map((_, i) => (
                    <li key={i}>
                      <Skeleton className="h-24 rounded-lg" />
                    </li>
                  ))
                ) : cards.length === 0 ? (
                  <li className="text-muted-foreground px-2 py-6 text-center text-xs">
                    {t('orders.board.emptyLane')}
                  </li>
                ) : (
                  cards.map((o) => (
                    <li key={o.id}>
                      <BoardCard order={o} />
                    </li>
                  ))
                )}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function BoardCard({ order }: { order: OrderSummaryDto }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const qc = useQueryClient();
  const { can } = useAuth();
  const moves = can('orders.edit') ? quickMoves(order.status) : [];
  const needsCount = ORDER_TRANSITIONS[order.status].some((to) => COUNT_REQUIRED_FOR[to]);

  const advance = useMutation({
    mutationFn: (to: OrderStatus) =>
      api(`/orders/${order.id}/transition`, {
        method: 'POST',
        body: { to, version: order.version },
      }),
    onSuccess: (_d, to) => {
      toast.success(
        t('orders.moved', { number: order.orderNumber, status: t(`orderStatus.${to}`) }),
      );
    },
    onError: (err) => handleOrderError(err, qc, t, order.id),
    onSettled: () => invalidateOperations(qc),
  });

  return (
    <article
      className={cn(
        'bg-card shadow-xs rounded-lg border p-3 transition-shadow hover:shadow-md',
        order.isOverdue && 'border-destructive/40',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <Link
          to={`/orders/${order.id}`}
          className="focus-visible:ring-ring/40 min-w-0 rounded font-medium hover:underline focus-visible:outline-none focus-visible:ring-[3px]"
        >
          <span className="tabular block text-sm">{order.orderNumber}</span>
          <span className="text-muted-foreground block truncate text-xs font-normal">
            {order.customer.name}
          </span>
        </Link>
        <div className="flex shrink-0 gap-1">
          {order.isExpress && (
            <Badge variant="warning" aria-label={t('orders.express')}>
              <ZapIcon className="size-3" />
            </Badge>
          )}
          <PriorityBadge priority={order.priority} />
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <OrderStatusBadge status={order.status} />
        <span className="text-muted-foreground tabular">
          {t('orders.piecesCount', { count: order.pieces })}
        </span>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span
          className={cn(
            'inline-flex items-center gap-1 text-xs',
            order.isOverdue ? 'text-destructive font-medium' : 'text-muted-foreground',
          )}
        >
          {order.status === 'ON_HOLD' ? (
            <PauseCircleIcon className="size-3.5" />
          ) : order.isOverdue ? (
            <AlertTriangleIcon className="size-3.5" />
          ) : (
            <ClockIcon className="size-3.5" />
          )}
          {order.dueAt ? f.relative(order.dueAt) : t('orders.noDueDate')}
        </span>
        {order.openDiscrepancies > 0 && (
          <Badge variant="warning">
            {t('orders.issuesCount', { count: order.openDiscrepancies })}
          </Badge>
        )}
      </div>
      {(moves.length > 0 || (needsCount && can('orders.edit'))) && (
        <div className="mt-3 border-t pt-2">
          {moves.length === 1 ? (
            <Button
              size="sm"
              variant="secondary"
              className="w-full"
              loading={advance.isPending}
              onClick={() => advance.mutate(moves[0]!)}
            >
              {t('orders.moveTo', { status: t(`orderStatus.${moves[0]!}`) })}
              <ChevronRightIcon />
            </Button>
          ) : moves.length > 1 ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="sm"
                  variant="secondary"
                  className="w-full"
                  loading={advance.isPending}
                >
                  {t('orders.advance')} <ChevronDownIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {moves.map((to) => (
                  <DropdownMenuItem key={to} onSelect={() => advance.mutate(to)}>
                    {t(`orderStatus.${to}`)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Button asChild size="sm" variant="outline" className="w-full">
              <Link to={`/orders/${order.id}`}>
                {t('orders.countToContinue')} <ChevronRightIcon />
              </Link>
            </Button>
          )}
        </div>
      )}
    </article>
  );
}
