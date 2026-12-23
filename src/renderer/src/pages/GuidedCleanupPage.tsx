import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  AppWindow,
  ChevronRight,
  CodeXml,
  Database,
  Download,
  Folder,
  FolderOpen,
  FolderX,
  ListChecks,
  Loader2,
  Package,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wrench,
  type LucideIcon
} from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { ErrorAlert } from '@/components/shared/ErrorAlert'
import { cn, formatBytes, formatDate } from '@/lib/utils'
import { retryable, useGuidedCleanupStore } from '@/stores/guided-cleanup-store'
import type { GuidedCategory, GuidedItem, GuidedRisk, ItemCheck } from '@shared/guided-types'
import type { DriveInfo } from '@shared/types'

const RISK_COLOUR: Record<GuidedRisk, string> = {
  safe: 'var(--success)',
  check: 'var(--warning)',
  keep: 'var(--text-muted)'
}
/** In the order the sidebar lists them. */
const CATEGORY_ICONS: Record<GuidedCategory, LucideIcon> = {
  updates: Download,
  developer: CodeXml,
  caches: Database,
  installers: Package,
  leftovers: FolderX,
  'ai-sessions': Sparkles,
  'recycle-bin': Trash2,
  programs: AppWindow,
  runtimes: Wrench
}
const CATEGORIES = Object.keys(CATEGORY_ICONS) as GuidedCategory[]
const muted = { color: 'var(--text-muted)' }
const secondary = { color: 'var(--text-secondary)' }
const primary = { color: 'var(--text-primary)' }

function Button({
  primaryAction,
  danger,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  primaryAction?: boolean
  danger?: boolean
}) {
  const fill = danger ? 'var(--danger)' : primaryAction ? 'var(--accent)' : null
  return (
    <button
      type="button"
      className="flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      style={
        fill
          ? { background: fill, borderColor: fill, color: 'var(--text-on-accent)' }
          : { borderColor: 'var(--border-medium)', color: 'var(--text-primary)' }
      }
      {...props}
    />
  )
}

function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section
      className="rounded-xl border p-5"
      style={{ background: 'var(--card-bg)', borderColor: 'var(--border-subtle)' }}
    >
      {title && (
        <h2 className="mb-3 text-sm font-semibold" style={primary}>
          {title}
        </h2>
      )}
      {children}
    </section>
  )
}

export function GuidedCleanupPage() {
  const { t } = useTranslation('guidedCleanup')
  const navigate = useNavigate()
  const store = useGuidedCleanupStore()
  const { phase, scan, selected, checks, confirmed, dryRun, progress, report, error } = store
  const [drives, setDrives] = useState<DriveInfo[]>([])
  const [asking, setAsking] = useState(false)
  const [chosen, setChosen] = useState<GuidedCategory | null>(null)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const busy = phase === 'scanning' || phase === 'checking' || phase === 'cleaning'

  useEffect(() => {
    window.kudu
      .diskDrives()
      .then(setDrives)
      .catch(() => setDrives([]))
  }, [])

  const items = scan?.items ?? []
  const picked = items.filter((item) => selected.has(item.id))
  const total = (rows: GuidedItem[]) => rows.reduce((sum, item) => sum + item.size, 0)
  const named = (id: string) => [...store.reported, ...items].find((item) => item.id === id)

  const goes = (check: ItemCheck) => {
    const item = named(check.id)
    return (
      !!item?.complete &&
      check.failures.length === 0 &&
      (check.holds.length === 0 || confirmed.has(check.id))
    )
  }
  const going = (checks ?? []).filter(goes)
  const goingItems = going.map((check) => named(check.id) as GuidedItem)

  const why = (reason: string, detail?: string) =>
    detail ? `${t(`reasons.${reason}`)} (${detail})` : t(`reasons.${reason}`)

  const inCategory = (category: GuidedCategory) =>
    items.filter((item) => item.category === category)
  const active = chosen ?? CATEGORIES.find((c) => inCategory(c).length > 0) ?? CATEGORIES[0]

  const toggleOpen = (id: string) => {
    const next = new Set(open)
    if (!next.delete(id)) next.add(id)
    setOpen(next)
  }

  function row(item: GuidedItem, number: number) {
    const picks = item.risk !== 'keep'
    const isOpen = open.has(item.id)
    return (
      <li
        key={item.id}
        className="overflow-hidden rounded-xl border"
        style={{ background: 'var(--card-bg)', borderColor: 'var(--border-default)' }}
      >
        <div className="flex items-start gap-3 px-4 py-3.5">
          <input
            type="checkbox"
            className="mt-1 h-4 w-4 shrink-0"
            style={{ accentColor: 'var(--accent)', visibility: picks ? 'visible' : 'hidden' }}
            aria-label={item.name}
            checked={selected.has(item.id)}
            disabled={!picks || phase !== 'review'}
            onChange={() => store.toggle(item.id)}
          />
          <button
            type="button"
            className="shrink-0 rounded p-1 hover:bg-[var(--bg-hover)]"
            aria-label={t('showPath', { name: item.name })}
            aria-expanded={isOpen}
            onClick={() => toggleOpen(item.id)}
          >
            <ChevronRight
              className={cn('h-3.5 w-3.5 transition-transform', isOpen && 'rotate-90')}
              style={muted}
            />
          </button>
          <Folder
            className="mt-1 h-4 w-4 shrink-0"
            style={{ color: selected.has(item.id) ? 'var(--accent)' : 'var(--text-muted)' }}
            strokeWidth={1.8}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-xs tabular-nums" style={muted}>
                {number}
              </span>
              <span className="break-all text-sm font-semibold" style={primary}>
                {item.name}
              </span>
              <span
                className="rounded-md border px-1.5 py-0.5 text-[11px] font-semibold"
                style={{ color: RISK_COLOUR[item.risk], borderColor: RISK_COLOUR[item.risk] }}
              >
                {t(`risks.${item.risk}`)}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed" style={secondary}>
              {t(`kinds.${item.kind}.what`)}
            </p>
            <p className="text-xs leading-relaxed" style={secondary}>
              <span className="font-semibold">{t('effectLabel')}: </span>
              {t(`kinds.${item.kind}.effect`)}
            </p>
            <p className="mt-1 text-[11px]" style={muted}>
              {[
                item.lastChanged > 0 &&
                  t('lastChanged', { when: formatDate(new Date(item.lastChanged)) }),
                item.installed && t('installed', { when: formatDate(new Date(item.installed)) }),
                item.usedBy?.length && t('usedBy', { names: item.usedBy.join(', ') }),
                item.needsAdmin && picks && t('needsAdmin')
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {!item.complete && (
              <p className="text-[11px]" style={{ color: 'var(--warning)' }}>
                {t('partialSize')}
              </p>
            )}
            {item.category === 'programs' && (
              <div className="mt-2">
                <Button onClick={() => void window.kudu.guidedOpenUninstall()}>
                  {t('openUninstall')}
                </Button>
              </div>
            )}
          </div>
          <span className="shrink-0 text-right text-sm font-semibold tabular-nums" style={primary}>
            {formatBytes(item.size)}
            {item.sizeEstimated && (
              <span className="block text-[11px] font-normal" style={muted}>
                {t('windowsEstimate')}
              </span>
            )}
          </span>
          {item.category !== 'recycle-bin' && (
            <button
              type="button"
              className="shrink-0 rounded p-1 hover:bg-[var(--bg-hover-2)]"
              title={t('openLocation')}
              aria-label={`${t('openLocation')}: ${item.name}`}
              onClick={() => void window.kudu.cleanerOpenLocation(item.path)}
            >
              <FolderOpen className="h-3.5 w-3.5" style={muted} />
            </button>
          )}
        </div>
        {isOpen && (
          <div
            className="border-t py-2 pl-14 pr-4 font-mono text-[11px]"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
          >
            {[item.path, ...(item.also ?? [])].map((path) => (
              <p key={path} className="break-all">
                {path}
              </p>
            ))}
          </div>
        )}
      </li>
    )
  }

  function sidebar() {
    return (
      <nav
        className="cleaner-categories w-56 shrink-0 space-y-1.5"
        aria-label={t('categoriesLabel')}
      >
        {CATEGORIES.map((category) => {
          const count = inCategory(category).length
          const isActive = active === category
          const Icon = CATEGORY_ICONS[category]
          return (
            <button
              key={category}
              type="button"
              aria-current={isActive || undefined}
              onClick={() => setChosen(category)}
              className="relative flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left transition-all"
              style={{
                background: isActive ? 'var(--accent-muted-bg)' : 'transparent',
                color: isActive ? 'var(--warning)' : 'var(--text-muted)'
              }}
            >
              {isActive && (
                <span
                  className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full"
                  style={{ background: 'var(--accent)' }}
                />
              )}
              <Icon className="h-[17px] w-[17px] shrink-0" strokeWidth={1.8} />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">{t(`categories.${category}`)}</span>
                <span className="block text-[11px]" style={muted}>
                  {t(`categoryHints.${category}`)}
                </span>
              </span>
              {count > 0 && (
                <span
                  className="rounded-md px-1.5 py-0.5 font-mono text-[11px]"
                  style={{ background: 'var(--bg-hover-2)', color: 'var(--text-muted)' }}
                >
                  {count}
                </span>
              )}
            </button>
          )
        })}
      </nav>
    )
  }

  function list() {
    const shown = inCategory(active)
    const here = shown.filter((item) => selected.has(item.id)).length
    return (
      <>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-xs" style={secondary}>
          <p className="flex-1">{t('pickedCounts', { here, elsewhere: picked.length - here })}</p>
          <button
            type="button"
            className="py-1 hover:underline"
            style={{ color: 'var(--accent)' }}
            onClick={store.selectAllSafe}
          >
            {t('selectAllSafe')}
          </button>
          <button
            type="button"
            className="py-1 hover:underline disabled:opacity-50"
            style={{ color: 'var(--accent)' }}
            disabled={picked.length === 0}
            onClick={store.selectNone}
          >
            {t('selectNone')}
          </button>
        </div>
        <h2 className="px-1 text-[11px] font-semibold uppercase tracking-wider" style={secondary}>
          {t(`categories.${active}`)}
        </h2>
        {shown.length === 0 ? (
          <p className="py-12 text-center text-[13px]" style={muted}>
            {t('emptyCategory')}
          </p>
        ) : (
          <ul className="space-y-1.5">
            {/* Rows keep the number of their place in the whole list. */}
            {shown.map((item) => row(item, items.indexOf(item) + 1))}
          </ul>
        )}
      </>
    )
  }

  function review() {
    if (!scan) return null
    return (
      <>
        {items.length > 0 && (
          <section className="pulse-cleaner-summary" aria-label={t('totalFound')}>
            <div>
              <span>{t('totalFound')}</span>
              <strong>{formatBytes(total(items))}</strong>
            </div>
            <div>
              <span>{t('itemCount', { count: items.length })}</span>
              <strong>
                {t('selected', { count: picked.length, size: formatBytes(total(picked)) })}
              </strong>
            </div>
          </section>
        )}
        {scan.warnings.map((warning) => {
          const licence = warning.kind === 'licence-bypass'
          return (
            <div
              key={warning.kind}
              role="alert"
              className="flex items-start gap-3 rounded-xl border p-4"
              style={{ borderColor: 'var(--warning)', background: 'var(--card-bg)' }}
            >
              <ShieldAlert className="h-5 w-5 shrink-0" style={{ color: 'var(--warning)' }} />
              <div className="flex-1 text-xs leading-relaxed" style={secondary}>
                <p className="text-sm font-semibold" style={primary}>
                  {t(licence ? 'warnings.licenceTitle' : 'warnings.antivirusTitle')}
                </p>
                {t(licence ? 'warnings.licenceBody' : 'warnings.antivirusBody', {
                  names: warning.names.join(', ')
                })}
              </div>
              {licence && (
                <Button onClick={() => navigate('/malware')}>{t('warnings.scanMalware')}</Button>
              )}
            </div>
          )
        })}
        {scan.unavailable.map((part) => (
          <p key={part} className="text-xs" style={muted}>
            {t(`unavailable.${part}`)}
          </p>
        ))}
        {items.length === 0 ? (
          <Card>
            <p className="text-sm" style={secondary}>
              {t('nothingFound')}
            </p>
          </Card>
        ) : (
          list()
        )}
      </>
    )
  }

  function confirmation() {
    if (!checks) return null
    const staying = checks.filter((check) => !goes(check))
    const secrets = checks.filter((check) => check.holds.length > 0 && check.failures.length === 0)
    const size = formatBytes(total(goingItems))
    return (
      <>
        <Card title={t('confirm.title')}>
          <p className="text-sm font-semibold" style={primary}>
            {t('confirm.willGo', { count: going.length, size })}
          </p>
          <ul className="mt-2 text-xs leading-relaxed" style={secondary}>
            {goingItems.map((item) => (
              <li key={item.id} className="flex justify-between gap-4">
                <span className="break-all">
                  {item.name} <span style={muted}>({t('confirm.ready')})</span>
                </span>
                <span className="shrink-0 tabular-nums">{formatBytes(item.size)}</span>
              </li>
            ))}
          </ul>
          {staying.length > 0 && (
            <>
              <p className="mt-4 text-sm font-semibold" style={primary}>
                {t('confirm.willStay', { count: staying.length })}
              </p>
              <ul className="mt-2 text-xs leading-relaxed" style={secondary}>
                {staying.map((check) => {
                  const [failure] = check.failures
                  return (
                    <li key={check.id} className="break-all">
                      <span className="font-semibold">{named(check.id)?.name}: </span>
                      {failure
                        ? why(failure.check, failure.detail)
                        : why(named(check.id)?.complete ? 'needs-confirmation' : 'unreadable')}
                    </li>
                  )
                })}
              </ul>
            </>
          )}
        </Card>
        {secrets.length > 0 && (
          <Card title={t('confirm.secretTitle')}>
            <p className="mb-2 text-xs" style={muted}>
              {t('confirm.secretHint')}
            </p>
            {secrets.map((check) => (
              <label
                key={check.id}
                className="flex items-start gap-3 py-1.5 text-sm"
                style={primary}
              >
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 shrink-0"
                  style={{ accentColor: 'var(--danger)' }}
                  checked={confirmed.has(check.id)}
                  onChange={() => store.confirm(check.id)}
                />
                <span className="break-all">
                  {t('confirm.secretItem', {
                    name: named(check.id)?.name,
                    lost: check.holds.map((kind) => t(`secrets.${kind}`)).join(', ')
                  })}
                </span>
              </label>
            ))}
          </Card>
        )}
        <Card>
          <p className="flex items-center gap-2 text-xs" style={secondary}>
            <AlertTriangle className="h-4 w-4 shrink-0" style={{ color: 'var(--warning)' }} />
            {t('confirm.permanent')}
          </p>
          {goingItems.some((item) => item.needsAdmin) && (
            <p className="mt-1 text-xs" style={secondary}>
              {t('confirm.adminNote')}
            </p>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <label className="flex flex-1 items-center gap-2 text-sm" style={primary}>
              <input
                type="checkbox"
                className="h-4 w-4"
                style={{ accentColor: 'var(--accent)' }}
                checked={dryRun}
                onChange={(event) => store.setDryRun(event.target.checked)}
              />
              {t('confirm.dryRun')}
            </label>
            <Button onClick={store.back}>{t('confirm.back')}</Button>
            {dryRun ? (
              <Button primaryAction onClick={() => void store.clean()}>
                {t('confirm.tryRun')}
              </Button>
            ) : (
              <Button danger disabled={going.length === 0} onClick={() => setAsking(true)}>
                <Trash2 className="h-4 w-4" />
                {t('confirm.delete')}
              </Button>
            )}
          </div>
        </Card>
        <ConfirmDialog
          open={asking}
          variant="danger"
          title={t('confirm.dialogTitle')}
          description={t('confirm.dialogBody', { count: going.length, size })}
          confirmLabel={t('confirm.delete')}
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false)
            void store.clean()
          }}
        />
      </>
    )
  }

  function results() {
    if (!report) return null
    const { freeBefore, freeAfter, stillReclaimable: still } = report
    const again = retryable(report)
    return (
      <>
        <Card title={t(report.dryRun ? 'report.dryTitle' : 'report.title')}>
          {report.dryRun && (
            <p className="mb-2 text-xs" style={secondary}>
              {t('report.dryBody')}
            </p>
          )}
          <p className="text-sm font-semibold" style={primary}>
            {freeBefore === null || freeAfter === null
              ? t('report.freeUnknown')
              : t('report.freeSpace', {
                  before: formatBytes(freeBefore),
                  after: formatBytes(freeAfter)
                })}
          </p>
          <ul className="mt-3 text-xs leading-relaxed">
            {report.outcomes.map((outcome) => (
              <li key={outcome.id} className="break-all py-0.5" style={secondary}>
                <span className="font-semibold" style={primary}>
                  {named(outcome.id)?.name}
                </span>
                {` · ${t(`outcomes.${outcome.outcome}`)}`}
                {outcome.removedBytes > 0 && ` · ${formatBytes(outcome.removedBytes)}`}
                {outcome.reason && ` · ${why(outcome.reason, outcome.detail)}`}
              </li>
            ))}
          </ul>
          {report.outcomes.some((o) => o.outcome === 'partial') && (
            <p className="mt-2 text-xs" style={muted}>
              {t('report.partialHint')}
            </p>
          )}
        </Card>
        <Card title={t('report.stillTitle')}>
          <ul className="text-xs leading-relaxed" style={secondary}>
            {(['notPicked', 'needsAdmin', 'inUse', 'other'] as const)
              .filter((key) => still[key] > 0)
              .map((key) => (
                <li key={key}>{t(`report.${key}`, { size: formatBytes(still[key]) })}</li>
              ))}
          </ul>
          <div className="mt-4 flex flex-wrap gap-3">
            <Button onClick={store.back}>{t('report.backToList')}</Button>
            {again.length > 0 && (
              <Button primaryAction onClick={() => void store.retry()}>
                {t('report.retry')}
              </Button>
            )}
          </div>
        </Card>
      </>
    )
  }

  function working() {
    return (
      <Card>
        <div className="flex items-center gap-3" role="status">
          <Loader2 className="h-5 w-5 animate-spin" style={{ color: 'var(--accent)' }} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold" style={primary}>
              {t(phase)}
            </p>
            <p className="truncate text-xs" style={muted}>
              {progress?.total
                ? t('cleaningProgress', { done: progress.done, total: progress.total })
                : progress?.path}
            </p>
          </div>
          <Button onClick={() => void store.cancel()}>{t('cancel')}</Button>
        </div>
      </Card>
    )
  }

  return (
    <div className="feature-page cleaner-page animate-fade-in">
      <PageHeader
        title={t('pageTitle')}
        description={t('description')}
        action={
          <>
            <label className="flex items-center gap-2 text-xs" style={secondary}>
              {t('drive')}
              <select
                className="rounded-xl border p-2 text-sm"
                style={{
                  background: 'var(--bg-subtle)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)'
                }}
                value={store.drive}
                disabled={busy}
                onChange={(event) => store.setDrive(event.target.value)}
              >
                {drives.length === 0 && <option value={store.drive}>{store.drive}:</option>}
                {drives.map((drive) => {
                  const letter = drive.letter.charAt(0).toUpperCase()
                  return (
                    <option key={letter} value={letter}>
                      {t('driveOption', {
                        letter,
                        label: drive.label,
                        free: formatBytes(drive.freeSpace, 0),
                        total: formatBytes(drive.totalSize, 0)
                      })}
                    </option>
                  )
                })}
              </select>
            </label>
            <Button primaryAction={!scan} disabled={busy} onClick={() => void store.runScan()}>
              <RefreshCw className="h-4 w-4" />
              {t(scan ? 'scanAgain' : 'scan')}
            </Button>
            {scan && (phase === 'review' || phase === 'checking') && (
              <Button
                primaryAction
                disabled={busy || picked.length === 0}
                onClick={() => void store.review()}
              >
                <ListChecks className="h-4 w-4" />
                {t('review')}
              </Button>
            )}
          </>
        }
      />

      {error && <ErrorAlert message={t(`errors.${error}`)} />}

      {phase === 'confirm' || phase === 'cleaning' || phase === 'report' ? (
        <div className="space-y-5 pb-8">
          {phase === 'cleaning' && working()}
          {phase === 'confirm' && confirmation()}
          {phase === 'report' && results()}
        </div>
      ) : (
        <div className="cleaner-workspace flex gap-5">
          {sidebar()}
          <div className="cleaner-results min-w-0 flex-1 space-y-3">
            {phase === 'idle' && (
              <Card>
                <p className="text-sm" style={secondary}>
                  {t('intro')}
                </p>
              </Card>
            )}
            {busy && working()}
            {phase === 'review' && review()}
          </div>
        </div>
      )}
    </div>
  )
}
