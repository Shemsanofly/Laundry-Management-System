# Design system

LinenFlow is an operations tool people keep open all day: reception desks, production floors,
back offices. The interface should feel calm and dense, and leave no doubt about what is safe to
click. These rules apply to every screen. The tokens live in
[`apps/web/src/styles/globals.css`](../apps/web/src/styles/globals.css). The components are
[shadcn/ui](https://ui.shadcn.com) (Radix primitives) under `apps/web/src/components/ui`, with
LinenFlow patterns in `apps/web/src/components/common`.

## Colour

Colours are OKLCH CSS variables with light and dark values, exposed to Tailwind as `bg-primary`,
`text-muted-foreground`, and so on. Never use raw hex values or Tailwind palette colours
(`bg-teal-600`) in feature code.

| Token                                       | Use                                                                  |
| ------------------------------------------- | -------------------------------------------------------------------- |
| `primary` (teal)                            | The one primary action per view, focus rings, selected states, links |
| `sidebar-*` (deep navy)                     | Navigation chrome, in both themes                                    |
| `background`, `card`, `popover`             | Surfaces: page, raised panels, overlays                              |
| `muted`, `muted-foreground`                 | Secondary text, table headers, disabled and placeholder content      |
| `accent`                                    | Hover and active rows, empty-state icon discs                        |
| `success`, `warning`, `info`, `destructive` | **Status only**: badges, alerts, meters, destructive confirmation    |
| `border`, `input`, `ring`                   | Lines, field borders, focus outline                                  |

Rules:

- One filled teal button per view. Other actions use `outline`, `secondary` or `ghost`.
- Status colours always come with a text label or icon. Colour is never the only signal.
- Destructive actions use `variant="destructive"` only inside the confirmation dialog. The menu
  item that opens it uses destructive text, not a filled button.
- Text on every surface meets WCAG AA contrast (4.5:1 for body text) in both themes. This
  includes badges (`text-*` on a 12% tint of the same colour), white text on filled `primary`
  and `destructive` buttons, and their hover states (which darken in the light theme). The light
  `primary`, `success`, `info` and `destructive` tones were chosen for that; check the ratio
  before changing one. `warning` is too light for text: use the badge's warning text colour.

## Typography

- **Inter Variable** (self-hosted with `@fontsource-variable`, no third-party requests), with
  `cv11` and `ss01` for clearer digits and letters.
- Base size 14 px in app views, 13 px in dense tables (`text-[13px]`).
- Figures use tabular numerals: tables do this automatically; use the `tabular` class elsewhere
  (stats, totals, counters).
- Page title: `text-xl font-semibold tracking-tight`. Section titles inside cards:
  `text-base font-semibold`. Avoid more than three type sizes on one screen.
- Money, dates and numbers go through `useFormatters()` so the workspace's currency, timezone,
  language and date format apply everywhere. TZS has no decimal places.

## Spacing, radius and elevation

- Tailwind's 4 px scale. Pages use `gap-6` between sections, cards `p-4`/`p-6`, form fields
  `gap-4`.
- Radius `--radius` 10 px (`rounded-lg`); inputs and buttons `rounded-md`; badges `rounded-md`.
- Elevation is mostly borders. Shadows are reserved for overlays (popover, dialog, sheet) and
  `shadow-xs` on buttons.

## Layout

- **App shell** (`components/layout/app-shell.tsx`): navy sidebar grouped by module that
  collapses to an icon rail (remembered per device) and becomes a slide-over below 1024 px. The
  top bar holds breadcrumbs (from route `handle.crumb`), the search / command palette (⌘K or
  Ctrl K), notifications and the user menu.
- Navigation shows only the modules the user's permissions allow. The API still enforces every
  permission; hiding a link is a convenience.
- **Page header** (`PageHeader`): title, one-line description, actions on the right.
- **Lists** use `DataTable` (TanStack Table): server-side pagination, sorting and filters in the
  toolbar, row selection with a bulk-action bar, and the filter state in the URL where it helps
  sharing.
- **Detail and edit** open in a right-side `Sheet` addressed by a query parameter
  (`?user=…`), so they can be linked and the list keeps its scroll position. Large editors (the
  role permission matrix) get their own route.
- Forms have a maximum width of about 42 rem. Tables use the full width.

## Components and patterns

| Need                  | Use                                                                                                                                                                                          |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Labelled form control | `Field` (React Hook Form + Zod), which links label, description and error to the control by `id` / `aria-describedby`. Use its render function for controls inside wrappers or `Controller`. |
| Confirmation          | `useConfirm()` (`ConfirmDialog`): says what will happen, names the object, and puts the destructive action on the right                                                                      |
| Loading               | `Skeleton` shaped like the content. Route-level `PageSkeleton` for lazy pages. No spinners for content areas                                                                                 |
| Empty                 | `EmptyState` with an icon, one sentence and the next action if the user can take it                                                                                                          |
| Error                 | `ErrorState` with the request ID and a retry. Toasts (`sonner`) for action results                                                                                                           |
| Status                | `Badge` with a semantic variant and a label                                                                                                                                                  |
| Unsaved changes       | Sticky save bar plus a navigation blocker with confirmation                                                                                                                                  |

## Motion

Framer Motion, kept small: 120–200 ms, ease-out, opacity and small translations only, for
overlays, save bars and first paint of a page. Nothing moves on its own or loops.
`prefers-reduced-motion` reduces all CSS animations and transitions to near zero.

## Accessibility

- Every interactive element is reachable and usable by keyboard, with a visible focus ring
  (`ring`). Radix primitives handle focus trapping and restoration in overlays.
- Icon-only buttons have an `aria-label` (and a tooltip). A button that shows text (initials, a
  count, a language code) is named by screen-reader text (`sr-only`) plus that visible text, not
  by an `aria-label` that hides it (WCAG 2.5.3, label in name). Controls are at least 32 px high
  on desktop; mobile operational screens use 44 px touch targets.
- `Tabs` only when each tab has its own `TabsContent` panel. To filter a list or switch its view,
  use `FilterTabs` (same look, toggle buttons with `aria-pressed`).
- A combobox is not named by its text: give it a form label or an `aria-label` (filters).
- Charts are hidden from assistive tech (`ChartFrame`) and have an `SrDataTable` alternative;
  set `accessibilityLayer={false}` so nothing inside them can take focus.
- `apps/web/e2e/accessibility.spec.ts` scans every page of the workspace (both themes), the
  customer portal (both themes) and the platform console with axe-core against WCAG 2.1 A and
  AA rules, and fails on any violation. Automated rules cover only part of WCAG; screen-reader
  wording, focus order and zoom still need a manual check.
- Form errors are announced through `aria-invalid` and `aria-describedby`, and the first invalid
  field gets focus on submit.
- Keyboard shortcuts are listed in the shortcuts dialog (`?`).

## Language and copy

- English and Kiswahili (`i18n/locales/en.json`, `sw.json`). Every visible string goes through
  `t()`. A test fails when a key is missing in either language, used without being defined, or
  has different interpolation variables in the two files.
- Plain, specific wording: buttons say what they do ("Disable user", not "Submit"); errors say
  what went wrong and what to do next. Sentence case everywhere.

## Dark mode

Light, dark and system themes. The choice is stored per device and applied by
`public/theme-init.js` before the first paint, so pages never flash. Every token has a dark
value; check new screens in both themes.
