import { useEffect, useState } from 'react'
import {
  Bell,
  ChevronRight,
  CloudDownload,
  DatabaseBackup,
  Droplets,
  Repeat2,
  Sparkles,
  Timer,
} from 'lucide-react'
import { Page } from '@/components/Page'
import { useNav } from '@/app/navigation'
import { useToast } from '@/components/ToastProvider'
import { api } from '@/lib/api'
import { formatDate, remainingText, todayISO } from '@/lib/format'
import type {
  AppInfo,
  AppSettings,
  CareState,
  Cycle,
  HomeOverview,
  LensReminderSetting,
  NotificationPermission,
} from '@/lib/types'

const MIRROR_SHORT: Record<string, string> = {
  official: '官方源',
  mirror: '镜像源',
  auto: '自动镜像',
}

export function SettingsPage() {
  const { push, version, refresh } = useNav()
  const toast = useToast()
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [permission, setPermission] = useState<NotificationPermission | null>(null)
  const [overview, setOverview] = useState<HomeOverview | null>(null)
  const [care, setCare] = useState<CareState | null>(null)
  const [lensReminder, setLensReminder] = useState<LensReminderSetting | null>(null)
  const [cycles, setCycles] = useState<Cycle[]>([])
  const [error, setError] = useState<string | null>(null)
  const [markingCare, setMarkingCare] = useState(false)

  useEffect(() => {
    let cancelled = false
    Promise.all([
      api.appInfo(),
      api.getAppSettings(),
      api.notificationPermission(),
      api.homeOverview(),
      api.careState(),
      api.lensReminderSetting(),
      api.listCycles(),
    ])
      .then(([nextInfo, nextSettings, nextPermission, nextOverview, nextCare, nextReminder, nextCycles]) => {
        if (cancelled) return
        setInfo(nextInfo)
        setSettings(nextSettings)
        setPermission(nextPermission)
        setOverview(nextOverview)
        setCare(nextCare)
        setLensReminder(nextReminder)
        setCycles(nextCycles)
        setError(null)
      })
      .catch((err: Error) => !cancelled && setError(err.message))
    return () => {
      cancelled = true
    }
  }, [version])

  const today = todayISO()
  const changedToday = care?.change.lastChangedDate === today

  const handleQuickCareChange = async (event: React.MouseEvent) => {
    event.stopPropagation()
    if (markingCare) return
    setMarkingCare(true)
    setError(null)
    try {
      const updated = await api.markCareChanged(today, null)
      setCare(updated)
      toast('已记录今日更换护理液')
      refresh()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setMarkingCare(false)
    }
  }

  const careDesc = (() => {
    if (!care) return { text: '加载中…', tone: '' }
    const bottleLabel = care.bottle
      ? [care.bottle.brand, care.bottle.name].filter(Boolean).join(' ')
      : ''
    const suffix = bottleLabel ? ` · ${bottleLabel}` : ''

    if (changedToday) {
      const nextText = care.change.nextChangedDate
        ? `下次 ${formatDate(care.change.nextChangedDate, true)}`
        : '已记录'
      return { text: `今天已更换 · ${nextText}`, tone: '' }
    }
    const days = care.change.daysUntilNext
    if (days === null || days === undefined) {
      return { text: `尚未记录更换${suffix}`, tone: '' }
    }
    if (days < 0) {
      return { text: `已逾期 ${Math.abs(days)} 天未换液${suffix}`, tone: 'overdue' }
    }
    if (days === 0) {
      return { text: `今天计划更换护理液${suffix}`, tone: 'today' }
    }
    return { text: `距下次更换还剩 ${days} 天${suffix}`, tone: '' }
  })()

  const builtinCycles = cycles.filter((cycle) => cycle.isBuiltin).length
  const customCycles = cycles.length - builtinCycles

  const bottleSummary = (() => {
    if (!care) return ''
    if (!care.bottle) return '未填写'
    if (!care.bottle.expiryDate) return '待补有效期'
    return remainingText(care.bottle.daysRemaining)
  })()

  const reminderSummary = (() => {
    if (!lensReminder) return ''
    if (!lensReminder.isActive) return '已关闭'
    return `提前 ${lensReminder.advanceDays} 天 · ${lensReminder.reminderTime}`
  })()

  const updateSummary = (() => {
    const mirror = MIRROR_SHORT[settings?.githubMirrorMode ?? 'auto'] ?? '自动镜像'
    if (info) return `v${info.version} · ${mirror}`
    return mirror
  })()

  return (
    <Page hero tabBar title="我的">
      <div className="settings-layout">
        {error ? (
          <div className="error-box" style={{ marginBottom: 14 }}>
            {error}
          </div>
        ) : null}

        {/* 品牌身份与在册摘要 */}
      <div className="profile-card">
        <div className="profile-avatar" aria-hidden="true">
          <Sparkles size={22} strokeWidth={2} />
        </div>
        <div className="profile-main">
          <div className="profile-title">偶尔萌</div>
          <div className="profile-sub">
            本地隐私存储 · 已在册 {overview?.stats.total ?? 0} 副美瞳
          </div>
        </div>
        {info ? <span className="profile-ver">v{info.version}</span> : null}
      </div>

      {/* 护理液快捷打卡 Bento 卡片 */}
      <div
        className="care-bento"
        role="button"
        tabIndex={0}
        onClick={() => push({ name: 'care' })}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            push({ name: 'care' })
          }
        }}
      >
        <span className="care-bento-icon" aria-hidden="true">
          <Droplets size={19} strokeWidth={1.9} />
        </span>
        <div className="care-bento-main">
          <div className="care-bento-title">伴侣盒护理液</div>
          <div className={`care-bento-desc ${careDesc.tone}`}>{careDesc.text}</div>
        </div>
        <button
          type="button"
          className={`care-bento-action ${changedToday ? 'done' : ''}`}
          disabled={markingCare || !care}
          onClick={handleQuickCareChange}
        >
          {markingCare ? '记录中' : changedToday ? '✓ 今日已换' : '已更换'}
        </button>
      </div>

      <div className="settings-group">
        <h3>提醒与护理</h3>
        <div className="settings-card">
          <button className="settings-row" onClick={() => push({ name: 'notifications' })}>
            <span className="lead">
              <Bell size={16} strokeWidth={1.9} />
            </span>
            <span>系统通知</span>
            <span className="value">
              {permission ? (
                <span className={permission.granted ? 'settings-value-ok' : 'settings-value-warn'}>
                  {permission.granted ? '已授权' : '未授权'}
                </span>
              ) : (
                '检查中'
              )}
              <ChevronRight size={15} />
            </span>
          </button>
          <button className="settings-row" onClick={() => push({ name: 'reminders' })}>
            <span className="lead">
              <Timer size={16} strokeWidth={1.9} />
            </span>
            <span>提醒设置</span>
            <span className="value">
              {reminderSummary}
              <ChevronRight size={15} />
            </span>
          </button>
          <button className="settings-row" onClick={() => push({ name: 'care' })}>
            <span className="lead blue">
              <Droplets size={16} strokeWidth={1.9} />
            </span>
            <span>护理液档案</span>
            <span className="value">
              {bottleSummary}
              <ChevronRight size={15} />
            </span>
          </button>
        </div>
      </div>

      <div className="settings-group">
        <h3>管理与数据</h3>
        <div className="settings-card">
          <button className="settings-row" onClick={() => push({ name: 'cycles' })}>
            <span className="lead amber">
              <Repeat2 size={16} strokeWidth={1.9} />
            </span>
            <span>周期管理</span>
            <span className="value">
              {cycles.length > 0
                ? customCycles > 0
                  ? `${builtinCycles} 内置 · ${customCycles} 自定义`
                  : `${builtinCycles} 内置`
                : ''}
              <ChevronRight size={15} />
            </span>
          </button>
          <button className="settings-row" onClick={() => push({ name: 'data' })}>
            <span className="lead green">
              <DatabaseBackup size={16} strokeWidth={1.9} />
            </span>
            <span>数据备份</span>
            <span className="value">
              导出 / 导入
              <ChevronRight size={15} />
            </span>
          </button>
          <button className="settings-row" onClick={() => push({ name: 'update' })}>
            <span className="lead violet">
              <CloudDownload size={16} strokeWidth={1.9} />
            </span>
            <span>版本与更新</span>
            <span className="value">
              {updateSummary}
              <ChevronRight size={15} />
            </span>
          </button>
        </div>
      </div>

      <footer className="settings-credit">
        <div>作者：程序员Eighteen &amp; 萌萌の妍妍大王</div>
        <div>命名：萌萌の妍妍大王</div>
      </footer>
      </div>
    </Page>
  )
}
