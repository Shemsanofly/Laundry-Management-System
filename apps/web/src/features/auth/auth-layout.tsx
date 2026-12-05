import { CheckCircle2Icon } from 'lucide-react';
import { motion } from 'framer-motion';
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Logo } from '@/components/common/logo';
import { LANGUAGES } from '@/i18n';
import { useChangeLanguage } from '@/features/profile/use-change-language';
import { cn } from '@/lib/utils';

export function AuthLayout({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const changeLanguage = useChangeLanguage();
  const points = [
    t('auth.marketing.point1'),
    t('auth.marketing.point2'),
    t('auth.marketing.point3'),
  ];
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="bg-sidebar text-sidebar-foreground relative hidden overflow-hidden p-10 lg:flex lg:flex-col">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage: 'radial-gradient(circle at 1px 1px, white 1px, transparent 0)',
            backgroundSize: '22px 22px',
          }}
        />
        <Logo inverted />
        <div className="relative mt-auto max-w-md">
          <h2 className="text-2xl font-semibold leading-snug text-white">
            {t('auth.marketing.headline')}
          </h2>
          <ul className="mt-6 space-y-3">
            {points.map((p) => (
              <li key={p} className="flex gap-3 text-sm">
                <CheckCircle2Icon className="text-sidebar-primary mt-0.5 size-4 shrink-0" />
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-sidebar-muted relative mt-10 text-xs">
          © {new Date().getFullYear()} LinenFlow · Zanzibar, Tanzania
        </p>
      </aside>
      <main className="flex flex-col px-5 py-6 sm:px-10">
        <div className="flex items-center justify-between">
          <Logo className="lg:invisible" />
          <div className="flex gap-1 text-xs" role="group" aria-label={t('language.label')}>
            {LANGUAGES.map((l) => (
              <button
                key={l.code}
                type="button"
                onClick={() => changeLanguage(l.code)}
                aria-pressed={i18n.language === l.code}
                className={cn(
                  'rounded px-2 py-1 transition',
                  i18n.language === l.code
                    ? 'bg-muted text-foreground font-medium'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-1 items-center justify-center py-10">
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="w-full max-w-sm"
          >
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            {subtitle && <p className="text-muted-foreground mt-1.5 text-sm">{subtitle}</p>}
            <div className="mt-7">{children}</div>
            {footer && (
              <div className="text-muted-foreground mt-6 text-center text-sm">{footer}</div>
            )}
          </motion.div>
        </div>
      </main>
    </div>
  );
}
