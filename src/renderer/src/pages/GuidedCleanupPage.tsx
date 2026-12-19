import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, Loader2, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { ErrorAlert } from '@/components/shared/ErrorAlert'
import { formatBytes, formatDate } from '@/lib/utils'
import { retryable, useGuidedCleanupStore } from '@/stores/guided-cleanup-store'
import type { GuidedItem, GuidedRisk, ItemCheck } from '@shared/guided-types'
import type { DriveInfo } from '@shared/types'

const RISK_COLOUR: Record<GuidedRisk, string> = {
  safe: 'var(--success)',
  check: 'var(--warning)',
  keep: 'var(--text-muted)'
}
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

  function row(item: GuidedItem, number: number) {
    const picks = item.risk !== 'keep'
    return (
      <li
        key={item.id}
        className="flex gap-3 border-t py-3 first:border-t-0"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <span className="w-8 shrink-0 text-right text-xs tabular-nums" style={muted}>
          {number}
        </span>
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 shrink-0"
          style={{ accentColor: 'var(--accent)', visibility: picks ? 'visible' : 'hidden' }}
          aria-label={item.name}
          checked={selected.has(item.id)}
          disabled={!picks || phase !== 'review'}
          onChange={() => store.toggle(item.id)}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="break-all text-sm font-semibold" style={primary}>
              {item.name}
            </span>
            <span
              className="rounded-md border px-1.5 py-0.5 text-[11px] font-semibold"
              style={{ color: RISK_COLOUR[item.risk], borderColor: RISK_COLOUR[item.risk] }}
            >
              {t(`risks.${item.risk}`)}
            </span>
            <span className="ml-auto text-sm font-semibold tabular-nums" style={primary}>
              {formatBytes(item.size)}
              {item.sizeEstimated && (
                <span className="ml-1 text-[11px] font-normal" style={muted}>
                  {t('windowsEstimate')}
                </span>
              )}
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed" style={secondary}>
            {t(`kinds.${item.kind}.what`)}
          </p>
          <p className="text-xs leading-relaxed" style={secondary}>
            <span className="font-semibold">{t('effectLabel')}: </span>
            {t(`kinds.${item.kind}.effect`)}
          </p>
          <p className="mt-1 break-all font-mono text-[11px]" style={muted}>
            {item.path}
          </p>
          <p className="text-[11px]" style={muted}>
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
      </li>
    )
  }

  function list() {
    // Rows keep the number of their place in the whole list.
    const categories = [...new Set(items.map((item) => item.category))]
    return categories.map((category) => (
      <Card key={category} title={t(`categories.${category}`)}>
        <ul>
          {items.map((item, index) =>
            item.category === category ? row(item, index + 1) : null
          )}
        </ul>
      </Card>
    ))
  }

  function review() {
    if (!scan) return null
    return (
      <>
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
          <>
            <div
              className="sticky top-0 z-10 flex flex-wrap items-center gap-3 rounded-xl border p-3"
              style={{ background: 'var(--card-bg)', borderColor: 'var(--border-medium)' }}
            >
              <div className="min-w-48 flex-1 text-xs" style={secondary}>
                <p>{t('found', { count: items.length, size: formatBytes(total(items)) })}</p>
                <p className="text-sm font-semibold" style={primary}>
                  {t('selected', { count: picked.length, size: formatBytes(total(picked)) })}
                </p>
              </div>
              <Button onClick={store.selectAllSafe}>{t('selectAllSafe')}</Button>
              <Button onClick={store.selectNone} disabled={picked.length === 0}>
                {t('selectNone')}
              </Button>
              <Button
                primaryAction
                disabled={picked.length === 0}
                onClick={() => void store.review()}
              >
                {t('review')}
              </Button>
            </div>
            {list()}
          </>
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
              <label key={check.id} className="flex items-start gap-3 py-1.5 text-sm" style={primary}>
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

  return (
    <div className="space-y-5 pb-8">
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
            <Button primaryAction disabled={busy} onClick={() => void store.runScan()}>
              <RefreshCw className="h-4 w-4" />
              {t(scan ? 'scanAgain' : 'scan')}
            </Button>
          </>
        }
      />

      {error && <ErrorAlert message={t(`errors.${error}`)} />}

      {phase === 'idle' && (
        <Card>
          <p className="text-sm" style={secondary}>
            {t('intro')}
          </p>
        </Card>
      )}

      {busy && (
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
      )}

      {phase === 'review' && review()}
      {phase === 'confirm' && confirmation()}
      {phase === 'report' && results()}
    </div>
  )
}
