import {
  SCAN_CHECKPOINTS,
  type ScanCheckpoint,
  type ScanEventDto,
  type ScanResolveDto,
} from '@linenflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRightIcon,
  CameraIcon,
  CameraOffIcon,
  ExternalLinkIcon,
  PackageIcon,
  ScanLineIcon,
  SearchIcon,
  WifiOffIcon,
} from 'lucide-react';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { useAuth, useSession } from '@/features/auth/auth-context';
import { useOnline } from '@/features/offline/hooks';
import { submitFieldAction } from '@/features/offline/sync';
import { OrderStatusBadge } from '@/features/ops/badges';
import { invalidateOperations } from '@/features/ops/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api, ApiError } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { CameraError, startCamera } from './camera';
import { useWedgeScanner } from './use-wedge-scanner';

/** The same code read again within this window is the camera seeing it twice. */
const REPEAT_MS = 3000;

const scanKeys = { resolve: (code: string) => ['scan', code] as const };

function normalise(raw: string) {
  return raw.trim().toUpperCase();
}

export function ScanPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const online = useOnline();
  const [code, setCode] = React.useState<string | null>(null);
  const [manual, setManual] = React.useState('');
  const [checkpoint, setCheckpoint] = React.useState<ScanCheckpoint | ''>('');
  const [autoRecord, setAutoRecord] = React.useState(false);
  const [recent, setRecent] = React.useState<{ code: string; at: number; queued: boolean }[]>([]);
  const lastRead = React.useRef<{ code: string; at: number } | null>(null);
  const canScan = can('linen_tracking.create');

  const record = useRecordScan((entry) => setRecent((r) => [entry, ...r].slice(0, 20)));

  const onRead = React.useCallback(
    (raw: string) => {
      const value = normalise(raw);
      if (value.length < 3 || value.length > 60) return;
      const now = Date.now();
      if (lastRead.current?.code === value && now - lastRead.current.at < REPEAT_MS) return;
      lastRead.current = { code: value, at: now };
      navigator.vibrate?.(40);
      setCode(value);
      setManual('');
      if (autoRecord && checkpoint && canScan) record.mutate({ code: value, checkpoint });
    },
    [autoRecord, checkpoint, canScan, record],
  );

  useWedgeScanner(onRead);

  return (
    <>
      <PageHeader title={t('scanning.title')} description={t('scanning.description')} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_1fr]">
        <div className="grid content-start gap-4">
          <CameraCard onCode={onRead} />
          <Card>
            <CardContent>
              <form
                className="grid gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (manual.trim()) onRead(manual);
                }}
              >
                <Label htmlFor="scan-code">{t('scanning.manualLabel')}</Label>
                <div className="flex gap-2">
                  <Input
                    id="scan-code"
                    className="h-12 font-mono text-base uppercase"
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    placeholder={t('scanning.manualPlaceholder')}
                    value={manual}
                    maxLength={60}
                    onChange={(e) => setManual(e.target.value)}
                  />
                  <Button
                    type="submit"
                    size="lg"
                    className="h-12"
                    aria-label={t('scanning.lookUp')}
                    disabled={manual.trim().length < 3}
                  >
                    <SearchIcon />
                  </Button>
                </div>
                <p className="text-muted-foreground text-xs">{t('scanning.wedgeHint')}</p>
              </form>
            </CardContent>
          </Card>
          {canScan && (
            <Card>
              <CardContent className="grid gap-3">
                <div className="grid gap-1.5">
                  <Label htmlFor="scan-checkpoint">{t('scanning.checkpoint')}</Label>
                  <Select
                    value={checkpoint}
                    onValueChange={(v) => setCheckpoint(v as ScanCheckpoint)}
                  >
                    <SelectTrigger id="scan-checkpoint" className="h-12 w-full">
                      <SelectValue placeholder={t('scanning.checkpointSuggested')} />
                    </SelectTrigger>
                    <SelectContent>
                      {SCAN_CHECKPOINTS.map((c) => (
                        <SelectItem key={c} value={c}>
                          {t(`scanning.checkpoints.${c}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <Label htmlFor="scan-auto">{t('scanning.auto')}</Label>
                    <p className="text-muted-foreground mt-0.5 text-xs">
                      {checkpoint ? t('scanning.autoHint') : t('scanning.autoNeedsCheckpoint')}
                    </p>
                  </div>
                  <Switch
                    id="scan-auto"
                    checked={autoRecord}
                    disabled={!checkpoint}
                    onCheckedChange={setAutoRecord}
                  />
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="grid content-start gap-4">
          {!online && (
            <p
              role="status"
              className="bg-warning/15 dark:text-warning flex items-center gap-2 rounded-lg px-4 py-3 text-sm text-[oklch(0.45_0.12_65)]"
            >
              <WifiOffIcon className="size-4 shrink-0" /> {t('scanning.offline')}
            </p>
          )}
          {code ? (
            <ResultCard
              key={code}
              code={code}
              checkpoint={checkpoint}
              onRecord={(cp) => record.mutate({ code, checkpoint: cp })}
              recording={record.isPending}
            />
          ) : (
            <Card>
              <CardContent className="text-muted-foreground flex flex-col items-center gap-3 py-12 text-center text-sm">
                <ScanLineIcon className="size-10 opacity-60" />
                {t('scanning.idle')}
              </CardContent>
            </Card>
          )}
          {recent.length > 0 && <RecentScans entries={recent} />}
        </div>
      </div>
    </>
  );
}

function useRecordScan(onDone: (entry: { code: string; at: number; queued: boolean }) => void) {
  const { t } = useTranslation();
  const { user, tenant } = useSession();
  const qc = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: ({ code, checkpoint }: { code: string; checkpoint: ScanCheckpoint }) => {
      const clientEventId = crypto.randomUUID();
      return submitFieldAction<ScanEventDto>(
        { userId: user.id, tenantId: tenant.id },
        {
          id: clientEventId,
          kind: 'scan',
          method: 'POST',
          url: '/scan-events',
          body: { code, checkpoint, scannedAt: new Date().toISOString(), clientEventId },
          label: {
            key: 'offline.kind.scan',
            params: { code, checkpoint: t(`scanning.checkpoints.${checkpoint}`) },
          },
          entity: { type: 'label', id: code },
        },
      );
    },
    onSuccess: (result, { code, checkpoint }) => {
      const label = t(`scanning.checkpoints.${checkpoint}`);
      if (result.queued) toast.success(t('scanning.recordedOffline', { code, checkpoint: label }));
      else {
        toast.success(t('scanning.recorded', { code, checkpoint: label }));
        void qc.invalidateQueries({ queryKey: scanKeys.resolve(code) });
      }
      onDone({ code, at: Date.now(), queued: result.queued });
    },
    onError: (err) => showApiError(err),
  });
}

function CameraCard({ onCode }: { onCode: (code: string) => void }) {
  const { t } = useTranslation();
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const stopRef = React.useRef<(() => void) | null>(null);
  const [state, setState] = React.useState<'off' | 'starting' | 'on'>('off');
  const [error, setError] = React.useState<string | null>(null);
  const handler = React.useRef(onCode);
  handler.current = onCode;

  const stop = React.useCallback(() => {
    stopRef.current?.();
    stopRef.current = null;
    setState('off');
  }, []);
  React.useEffect(() => stop, [stop]);

  const start = async () => {
    if (!videoRef.current) return;
    setError(null);
    setState('starting');
    try {
      stopRef.current = await startCamera(videoRef.current, (c) => handler.current(c));
      setState('on');
    } catch (err) {
      setState('off');
      const kind = err instanceof CameraError ? err.kind : 'failed';
      setError(t(`scanning.camera.${kind}`));
    }
  };

  return (
    <Card className="overflow-hidden py-0">
      <div className="relative aspect-[4/3] bg-black">
        <video
          ref={videoRef}
          className="size-full object-cover"
          muted
          playsInline
          aria-label={t('scanning.camera.preview')}
          hidden={state === 'off'}
        />
        {state === 'on' && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-[18%] rounded-lg border-2 border-white/80"
          />
        )}
        {state !== 'on' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 text-center text-sm text-white/80">
            <CameraIcon className="size-8" />
            {error ?? t('scanning.camera.hint')}
          </div>
        )}
      </div>
      <div className="p-3">
        {state === 'on' ? (
          <Button variant="outline" size="lg" className="w-full" onClick={stop}>
            <CameraOffIcon /> {t('scanning.camera.stop')}
          </Button>
        ) : (
          <Button
            size="lg"
            className="w-full"
            loading={state === 'starting'}
            onClick={() => void start()}
          >
            <CameraIcon /> {t('scanning.camera.start')}
          </Button>
        )}
      </div>
    </Card>
  );
}

function ResultCard({
  code,
  checkpoint,
  onRecord,
  recording,
}: {
  code: string;
  checkpoint: ScanCheckpoint | '';
  onRecord: (checkpoint: ScanCheckpoint) => void;
  recording: boolean;
}) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const online = useOnline();
  const query = useQuery({
    queryKey: scanKeys.resolve(code),
    queryFn: ({ signal }) => api<ScanResolveDto>('/scan/resolve', { query: { code }, signal }),
    retry: false,
    // Fail fast offline (instead of pausing) so the scan can still be recorded.
    networkMode: 'always',
  });
  const offline = query.error instanceof ApiError && query.error.status === 0;
  const canScan = can('linen_tracking.create');

  const header = (
    <CardHeader>
      <CardTitle className="flex flex-wrap items-center gap-2 font-mono text-lg">
        {code}
        {query.data && <Badge variant="info">{t(`scanning.kind.${query.data.kind}`)}</Badge>}
      </CardTitle>
    </CardHeader>
  );

  if (query.isPending) {
    return (
      <Card>
        {header}
        <CardContent className="grid gap-2">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-24 w-full" />
        </CardContent>
      </Card>
    );
  }

  if (query.isError) {
    return (
      <Card data-testid="scan-result">
        {header}
        <CardContent className="grid gap-3">
          {offline || !online ? (
            <p className="text-muted-foreground text-sm">{t('scanning.offlineLookup')}</p>
          ) : (
            <ErrorState error={query.error} onRetry={() => void query.refetch()} className="py-4" />
          )}
          {(offline || !online) && canScan && (
            <RecordButton checkpoint={checkpoint} onRecord={onRecord} recording={recording} />
          )}
        </CardContent>
      </Card>
    );
  }

  const result = query.data;
  const order = result.order;
  return (
    <Card data-testid="scan-result">
      {header}
      <CardContent className="grid gap-4">
        {order && (
          <OrderResult
            result={result}
            checkpoint={checkpoint}
            onRecord={onRecord}
            recording={recording}
          />
        )}
        {result.batch && (
          <div className="grid gap-3">
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <div>
                <dt className="text-muted-foreground text-xs">{t('scanning.batch.stage')}</dt>
                <dd>{t(`production.stage.${result.batch.stage}`)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">{t('scanning.batch.machine')}</dt>
                <dd>{result.batch.machine?.name ?? '—'}</dd>
              </div>
            </dl>
            {result.batch.orders.length > 0 && (
              <div className="grid gap-1">
                <span className="text-muted-foreground text-xs">{t('scanning.batch.orders')}</span>
                <ul className="flex flex-wrap gap-2">
                  {result.batch.orders.map((o) => (
                    <li key={o.id}>
                      {can('orders.view') ? (
                        <Button asChild size="sm" variant="outline">
                          <Link to={`/orders/${o.id}`}>{o.orderNumber}</Link>
                        </Button>
                      ) : (
                        <Badge variant="outline">{o.orderNumber}</Badge>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {can('production.view') && (
              <Button asChild size="lg" variant="outline">
                <Link to={`/production/batches/${result.batch.id}`}>
                  <ExternalLinkIcon /> {t('scanning.openBatch')}
                </Link>
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function RecordButton({
  checkpoint,
  onRecord,
  recording,
}: {
  checkpoint: ScanCheckpoint | '';
  onRecord: (checkpoint: ScanCheckpoint) => void;
  recording: boolean;
}) {
  const { t } = useTranslation();
  if (!checkpoint) {
    return <p className="text-muted-foreground text-xs">{t('scanning.pickCheckpoint')}</p>;
  }
  return (
    <Button
      size="lg"
      className="h-14 text-base"
      loading={recording}
      onClick={() => onRecord(checkpoint)}
    >
      <ScanLineIcon />
      {t('scanning.recordAt', { checkpoint: t(`scanning.checkpoints.${checkpoint}`) })}
    </Button>
  );
}

function OrderResult({
  result,
  checkpoint,
  onRecord,
  recording,
}: {
  result: ScanResolveDto;
  checkpoint: ScanCheckpoint | '';
  onRecord: (checkpoint: ScanCheckpoint) => void;
  recording: boolean;
}) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { user, tenant } = useSession();
  const f = useFormatters();
  const qc = useQueryClient();
  const order = result.order!;
  const effective = checkpoint || order.suggestedCheckpoint || '';
  const pieces = order.items.reduce((n, i) => n + i.qtyExpected, 0);

  const transition = useMutation({
    networkMode: 'always',
    mutationFn: (to: (typeof order.nextStatuses)[number]) =>
      submitFieldAction(
        { userId: user.id, tenantId: tenant.id },
        {
          kind: 'order.transition',
          method: 'POST',
          url: `/orders/${order.id}/transition`,
          body: { to, fromStatus: order.status },
          label: {
            key: 'offline.kind.transition',
            params: { order: order.orderNumber, status: t(`orderStatus.${to}`) },
          },
          entity: { type: 'order', id: order.id },
        },
      ),
    onSuccess: (res, to) => {
      const status = t(`orderStatus.${to}`);
      if (res.queued) {
        toast.success(t('scanning.movedOffline', { order: order.orderNumber, status }));
        return;
      }
      toast.success(t('scanning.moved', { order: order.orderNumber, status }));
      void qc.invalidateQueries({ queryKey: ['scan'] });
      invalidateOperations(qc);
    },
    onError: (err) => showApiError(err),
  });

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold">{order.customer.name}</p>
          <p className="text-muted-foreground text-xs">
            {order.orderNumber} · {order.branch.name} · {t('logistics.pieces', { count: pieces })}
            {order.dueAt ? ` · ${t('scanning.due', { date: f.dateTime(order.dueAt) })}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {order.isExpress && <Badge variant="warning">{t('scanning.express')}</Badge>}
          <OrderStatusBadge status={order.status} />
        </div>
      </div>

      {result.bag && (
        <div className="bg-muted/50 flex items-center gap-3 rounded-lg p-3 text-sm">
          <PackageIcon className="text-muted-foreground size-5 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              {t('scanning.bag', { n: result.bag.sequence })}
              {result.bag.label ? ` · ${result.bag.label}` : ''}
            </p>
            <p className="text-muted-foreground text-xs">
              {result.bag.lastCheckpoint
                ? t('scanning.lastSeen', {
                    checkpoint: t(`scanning.checkpoints.${result.bag.lastCheckpoint}`),
                    time: f.dateTime(result.bag.lastScannedAt!),
                  })
                : t('scanning.neverScanned')}
            </p>
          </div>
        </div>
      )}

      <ul className="divide-y rounded-lg border text-sm">
        {order.items.map((i) => (
          <li key={i.id} className="flex justify-between gap-3 px-3 py-2">
            <span className="min-w-0 truncate">{i.label}</span>
            <span className="tabular text-muted-foreground">
              {i.qtyReceived ?? i.qtyCollected ?? i.qtyExpected}
            </span>
          </li>
        ))}
      </ul>

      {order.canScan && (
        <RecordButton checkpoint={effective} onRecord={onRecord} recording={recording} />
      )}

      {order.nextStatuses.length > 0 && (
        <div className="grid gap-2">
          <span className="text-muted-foreground text-xs">{t('scanning.moveTo')}</span>
          <div className="grid gap-2 sm:grid-cols-2">
            {order.nextStatuses.map((s) => (
              <Button
                key={s}
                size="lg"
                variant="outline"
                className="h-14 justify-between text-base"
                disabled={transition.isPending}
                onClick={() => transition.mutate(s)}
              >
                {t(`orderStatus.${s}`)} <ArrowRightIcon />
              </Button>
            ))}
          </div>
        </div>
      )}
      {order.countStatuses.length > 0 && (
        <p className="text-muted-foreground text-xs">
          {t('scanning.needsCount', {
            statuses: order.countStatuses.map((s) => t(`orderStatus.${s}`)).join(', '),
          })}
        </p>
      )}

      {can('orders.view') && (
        <Button asChild size="lg" variant="ghost">
          <Link to={`/orders/${order.id}`}>
            <ExternalLinkIcon /> {t('scanning.openOrder')}
          </Link>
        </Button>
      )}
    </div>
  );
}

function RecentScans({ entries }: { entries: { code: string; at: number; queued: boolean }[] }) {
  const { t } = useTranslation();
  const f = useFormatters();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">{t('scanning.recent')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y text-sm">
          {entries.map((e) => (
            <li key={`${e.code}-${e.at}`} className="flex items-center justify-between gap-3 py-2">
              <span className="font-mono">{e.code}</span>
              <span className="text-muted-foreground flex items-center gap-2 text-xs">
                {e.queued && <Badge variant="info">{t('offline.status.pending')}</Badge>}
                {f.dateTime(new Date(e.at))}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
