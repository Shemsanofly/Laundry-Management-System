import { ChevronRightIcon } from 'lucide-react';
import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useMatches } from 'react-router';

export interface RouteHandle {
  crumb?: string;
}

export function Breadcrumbs() {
  const { t } = useTranslation();
  const crumbs = useMatches()
    .filter((m) => (m.handle as RouteHandle | undefined)?.crumb)
    .map((m) => ({ path: m.pathname, label: t((m.handle as RouteHandle).crumb!) }));
  if (!crumbs.length) return null;
  return (
    <nav aria-label={t('nav.breadcrumbs')} className="min-w-0">
      <ol className="flex items-center gap-1.5 text-sm">
        {crumbs.map((c, i) => (
          <Fragment key={c.path}>
            {i > 0 && (
              <ChevronRightIcon
                className="text-muted-foreground/60 size-3.5 shrink-0"
                aria-hidden
              />
            )}
            <li className="min-w-0 truncate">
              {i === crumbs.length - 1 ? (
                <span aria-current="page" className="text-foreground font-medium">
                  {c.label}
                </span>
              ) : (
                <Link to={c.path} className="text-muted-foreground hover:text-foreground">
                  {c.label}
                </Link>
              )}
            </li>
          </Fragment>
        ))}
      </ol>
    </nav>
  );
}
