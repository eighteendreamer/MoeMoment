import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  CalendarCheck,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Pencil,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import { Page } from '@/components/Page'
import { StatusChip } from '@/components/LensRow'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Button } from '@/components/arc/button/button'
import { Calendar } from '@/components/arc/calendar/calendar'
import { Dialog, DialogContent } from '@/components/arc/dialog/dialog'
import { useNav } from '@/app/navigation'
import { useToast } from '@/components/ToastProvider'
import { api, imageUrl } from '@/lib/api'
import {
  cycleText,
  dateToISO,
  formatDate,
  isoToDate,
  remainingText,
  remainingTone,
  todayISO,
} from '@/lib/format'
import type { Lens } from '@/lib/types'

/** 多图自动轮播间隔（毫秒） */
const BANNER_INTERVAL_MS = 3200
/** 判定为滑动切图的横向位移阈值（像素） */
const SWIPE_THRESHOLD = 42

const SPEC_FIELDS: { key: keyof Lens['lensSpecs']; label: string; suffix?: string }[] = [
  { key: 'Lens_diameter', label: '镜片直径', suffix: ' mm' },
  { key: 'Colored_diameter', label: '着色直径', suffix: ' mm' },
  { key: 'Moisture_content', label: '含水量', suffix: ' %' },
  { key: 'Base_arc', label: '基弧', suffix: ' mm' },
  { key: 'Left_eye_prescription', label: '左眼度数', suffix: ' D' },
  { key: 'right_eye_prescription', label: '右眼度数', suffix: ' D' },
]

const SOURCE_TEXT: Record<string, string> = {
  package: '按包装有效期计算',
  usage: '按开封日期与使用周期计算',
  earlier_of_both: '包装有效期与使用周期取较早者',
  none: '尚未能计算到期日',
}

interface TimelineInfo {
  percent: number
  toneClass: 'in_use' | 'soon' | 'expired' | 'unopened'
  startLabel: string
  endLabel: string
}

function buildTimeline(lens: Lens): TimelineInfo | null {
  if (lens.status === 'discarded' || !lens.expiryDate) return null

  const expiry = isoToDate(lens.expiryDate)
  const today = isoToDate(todayISO())
  if (!expiry || !today) return null

  if (lens.status === 'opened' && lens.openedAt) {
    const opened = isoToDate(lens.openedAt)
    if (opened) {
      const dayMs = 86_400_000
      const totalDays = Math.max(1, Math.round((expiry.getTime() - opened.getTime()) / dayMs))
      const elapsedDays = Math.max(0, Math.round((today.getTime() - opened.getTime()) / dayMs))
      const percent =
        lens.state === 'expired'
          ? 100
          : Math.min(100, Math.max(6, Math.round((elapsedDays / totalDays) * 100)))
      const toneClass =
        lens.state === 'expired' ? 'expired' : lens.isExpiringSoon ? 'soon' : 'in_use'
      return {
        percent,
        toneClass,
        startLabel: `开封 ${formatDate(lens.openedAt, true)}`,
        endLabel: `到期 ${formatDate(lens.expiryDate, true)}`,
      }
    }
  }

  const toneClass =
    lens.state === 'expired' ? 'expired' : lens.isExpiringSoon ? 'soon' : 'unopened'
  const percent = lens.state === 'expired' ? 100 : lens.isExpiringSoon ? 85 : 18
  return {
    percent,
    toneClass,
    startLabel: lens.status === 'opened' ? '已开封' : '未开封',
    endLabel: `有效期至 ${formatDate(lens.expiryDate, true)}`,
  }
}

function openStateText(lens: Lens): string {
  if (lens.status === 'discarded') {
    return lens.discardedAt ? `已丢弃 · ${formatDate(lens.discardedAt)}` : '已丢弃'
  }
  if (lens.status === 'opened') {
    return lens.openedAt ? `已开封 · ${formatDate(lens.openedAt)}` : '已开封'
  }
  return '未开封'
}

interface SwipeState {
  pointerId: number
  startX: number
  startY: number
  startTime: number
  locked: 'x' | 'y' | null
  moved: boolean
}

export function LensDetailPage({ id }: { id: number }) {
  const { push, back, refresh, version } = useNav()
  const toast = useToast()
  const [lens, setLens] = useState<Lens | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [openDialog, setOpenDialog] = useState(false)
  const [discardDialog, setDiscardDialog] = useState(false)
  const [deleteDialog, setDeleteDialog] = useState(false)
  const [openedDate, setOpenedDate] = useState<Date | undefined>(isoToDate(todayISO()))
  const [openCalendar, setOpenCalendar] = useState(false)

  // 头图轮播：支持触摸滑动 + 鼠标拖拽 + 自动轮播
  const [activeSlide, setActiveSlide] = useState(0)
  const [dragOffset, setDragOffset] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const [bannerHovered, setBannerHovered] = useState(false)
  const bannerSwipeRef = useRef<SwipeState | null>(null)

  // 全屏灯箱预览（null 表示关闭，数字表示当前预览的图片索引）
  const [previewIndex, setPreviewIndex] = useState<number | null>(null)
  const [lightboxDrag, setLightboxDrag] = useState(0)
  const [lightboxDragging, setLightboxDragging] = useState(false)
  const lightboxSwipeRef = useRef<SwipeState | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    api
      .getLens(id)
      .then((data) => {
        setLens(data)
        setActiveSlide(0)
        setError(null)
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false))
  }, [id])

  useEffect(() => {
    load()
  }, [load, version])

  const imageSources = useMemo(
    () =>
      (lens?.images ?? [])
        .map((img) => ({ id: img.id, src: imageUrl(img.path) }))
        .filter((item): item is { id: number; src: string } => Boolean(item.src)),
    [lens],
  )

  const imageCount = imageSources.length
  const safeSlide = imageCount > 0 ? activeSlide % imageCount : 0

  const stepBanner = useCallback(
    (delta: number) => {
      if (imageCount <= 1) return
      setActiveSlide((prev) => (prev + delta + imageCount) % imageCount)
    },
    [imageCount],
  )

  // 多图自动轮播：悬停、拖拽或打开全屏预览时暂停，手动切换后自动重新计时
  useEffect(() => {
    if (imageCount <= 1 || isDragging || bannerHovered || previewIndex !== null) return
    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % imageCount)
    }, BANNER_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [imageCount, isDragging, bannerHovered, previewIndex, safeSlide])

  // 全屏预览键盘支持（ESC 关闭、左右键切图）
  useEffect(() => {
    if (previewIndex === null) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPreviewIndex(null)
      } else if (event.key === 'ArrowLeft' && imageCount > 1) {
        setPreviewIndex((prev) => (prev === null ? null : (prev - 1 + imageCount) % imageCount))
      } else if (event.key === 'ArrowRight' && imageCount > 1) {
        setPreviewIndex((prev) => (prev === null ? null : (prev + 1) % imageCount))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [previewIndex, imageCount])

  // 头图指针拖拽/滑动
  const onBannerPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    bannerSwipeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: Date.now(),
      locked: null,
      moved: false,
    }
    setDragOffset(0)
  }

  const onBannerPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const swipe = bannerSwipeRef.current
    if (!swipe || swipe.pointerId !== event.pointerId) return
    const dx = event.clientX - swipe.startX
    const dy = event.clientY - swipe.startY

    if (!swipe.locked) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return
      if (Math.abs(dx) >= Math.abs(dy)) {
        swipe.locked = 'x'
        swipe.moved = true
        setIsDragging(true)
        event.currentTarget.setPointerCapture(event.pointerId)
      } else {
        swipe.locked = 'y'
        return
      }
    }

    if (swipe.locked === 'x') {
      // 单张图片或边缘时施加阻尼
      const damped = imageCount <= 1 ? dx * 0.2 : dx
      setDragOffset(damped)
    }
  }

  const finishBannerPointer = (event: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const swipe = bannerSwipeRef.current
    if (!swipe || swipe.pointerId !== event.pointerId) return
    bannerSwipeRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }

    const dx = event.clientX - swipe.startX
    const elapsed = Math.max(1, Date.now() - swipe.startTime)
    const velocity = Math.abs(dx) / elapsed

    setIsDragging(false)
    setDragOffset(0)

    if (cancelled) return

    if (swipe.locked === 'x' && imageCount > 1) {
      if (Math.abs(dx) >= SWIPE_THRESHOLD || (Math.abs(dx) >= 18 && velocity > 0.35)) {
        stepBanner(dx < 0 ? 1 : -1)
      }
      return
    }

    // 轻点（没有发生明显位移）→ 直接打开全屏图片预览
    if (!swipe.moved && Math.abs(dx) < 8 && Math.abs(event.clientY - swipe.startY) < 8) {
      setPreviewIndex(safeSlide)
    }
  }

  // 全屏灯箱指针拖拽/滑动与点击关闭
  const onLightboxPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    lightboxSwipeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: Date.now(),
      locked: null,
      moved: false,
    }
    setLightboxDrag(0)
  }

  const onLightboxPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const swipe = lightboxSwipeRef.current
    if (!swipe || swipe.pointerId !== event.pointerId) return
    const dx = event.clientX - swipe.startX
    const dy = event.clientY - swipe.startY

    if (!swipe.locked) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return
      if (Math.abs(dx) >= Math.abs(dy)) {
        swipe.locked = 'x'
        swipe.moved = true
        setLightboxDragging(true)
        event.currentTarget.setPointerCapture(event.pointerId)
      } else {
        swipe.locked = 'y'
        swipe.moved = true
        return
      }
    }

    if (swipe.locked === 'x') {
      const damped = imageCount <= 1 ? dx * 0.2 : dx
      setLightboxDrag(damped)
    }
  }

  const finishLightboxPointer = (event: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const swipe = lightboxSwipeRef.current
    if (!swipe || swipe.pointerId !== event.pointerId) return
    lightboxSwipeRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }

    const dx = event.clientX - swipe.startX
    const dy = event.clientY - swipe.startY
    const elapsed = Math.max(1, Date.now() - swipe.startTime)
    const velocity = Math.abs(dx) / elapsed

    setLightboxDragging(false)
    setLightboxDrag(0)

    if (cancelled) return

    if (swipe.locked === 'x' && imageCount > 1 && previewIndex !== null) {
      if (Math.abs(dx) >= SWIPE_THRESHOLD || (Math.abs(dx) >= 18 && velocity > 0.35)) {
        const nextIdx = (previewIndex + (dx < 0 ? 1 : -1) + imageCount) % imageCount
        setPreviewIndex(nextIdx)
        setActiveSlide(nextIdx)
      }
      return
    }

    // 轻点或向下轻滑关闭预览
    if ((!swipe.moved && Math.abs(dx) < 8 && Math.abs(dy) < 8) || (swipe.locked === 'y' && dy > 70)) {
      setPreviewIndex(null)
    }
  }

  const timeline = useMemo(() => (lens ? buildTimeline(lens) : null), [lens])

  const filledSpecCount = useMemo(() => {
    if (!lens) return 0
    return SPEC_FIELDS.filter((field) => {
      const value = lens.lensSpecs[field.key]
      return value !== undefined && value !== null && !Number.isNaN(value)
    }).length
  }, [lens])

  const handleOpen = async () => {
    setBusy(true)
    try {
      const updated = await api.openLens(id, dateToISO(openedDate))
      setLens(updated)
      setOpenDialog(false)
      toast('已标记开封')
      refresh()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const handleDiscard = async () => {
    setBusy(true)
    try {
      const updated = await api.discardLens(id)
      setLens(updated)
      setDiscardDialog(false)
      toast('已标记为丢弃')
      refresh()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async () => {
    setBusy(true)
    try {
      await api.deleteLens(id)
      setDeleteDialog(false)
      toast('记录已删除')
      refresh()
      back()
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  const handleRestore = async () => {
    setBusy(true)
    try {
      const updated = await api.restoreLens(id)
      setLens(updated)
      toast('已恢复为未开封')
      refresh()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (loading && !lens) {
    return (
      <Page title="美瞳详情">
        <div className="skeleton" style={{ height: 220, marginBottom: 14 }} />
        <div className="skeleton" style={{ height: 132, marginBottom: 14 }} />
        <div className="skeleton" style={{ height: 160 }} />
      </Page>
    )
  }

  if (!lens) {
    return (
      <Page title="美瞳详情">
        <div className="error-box">{error ?? '未能加载这条美瞳记录'}</div>
      </Page>
    )
  }

  const tone = remainingTone(lens.daysRemaining)
  const hasImages = imageCount > 0
  const initial = (lens.name.trim().charAt(0) || lens.brand.trim().charAt(0) || '·').toUpperCase()

  return (
    <div className="app-shell">
      <div className="detail-scroll page-enter">
        {/* 顶部沉浸式头图：支持触摸滑动、鼠标拖拽、自动轮播，点击直接全屏看图 */}
        <div
          className={`detail-media ${hasImages ? '' : 'is-empty'}`}
          onMouseEnter={() => setBannerHovered(true)}
          onMouseLeave={() => setBannerHovered(false)}
        >
          <div className="detail-float-bar">
            <button
              type="button"
              className="glass-icon-button"
              onClick={back}
              aria-label="返回"
            >
              <ArrowLeft size={19} strokeWidth={2} />
            </button>
            {lens.status !== 'discarded' ? (
              <button
                type="button"
                className="glass-icon-button"
                onClick={() => push({ name: 'lens-form', id: lens.id })}
                aria-label="编辑美瞳"
              >
                <Pencil size={16} strokeWidth={2} />
              </button>
            ) : null}
          </div>

          {hasImages ? (
            <>
              <div
                className={`detail-gallery ${isDragging ? 'is-dragging' : ''}`}
                onPointerDown={onBannerPointerDown}
                onPointerMove={onBannerPointerMove}
                onPointerUp={(event) => finishBannerPointer(event, false)}
                onPointerCancel={(event) => finishBannerPointer(event, true)}
              >
                <div
                  className="detail-track"
                  style={{
                    transform: `translate3d(calc(-${safeSlide * 100}% + ${dragOffset}px), 0, 0)`,
                  }}
                >
                  {imageSources.map((image, idx) => (
                    <div key={image.id} className="detail-slide">
                      <img
                        src={image.src}
                        alt={`${lens.name} 照片 ${idx + 1}`}
                        draggable={false}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="detail-media-scrim" aria-hidden="true" />

              {imageCount > 1 ? (
                <>
                  <button
                    type="button"
                    className="detail-nav-arrow prev"
                    aria-label="上一张"
                    onClick={() => stepBanner(-1)}
                  >
                    <ChevronLeft size={18} strokeWidth={2.2} />
                  </button>
                  <button
                    type="button"
                    className="detail-nav-arrow next"
                    aria-label="下一张"
                    onClick={() => stepBanner(1)}
                  >
                    <ChevronRight size={18} strokeWidth={2.2} />
                  </button>

                  <div className="detail-media-dots" role="tablist" aria-label="照片切换">
                    {imageSources.map((image, idx) => (
                      <button
                        key={image.id}
                        type="button"
                        className={`detail-media-dot ${idx === safeSlide ? 'active' : ''}`}
                        onClick={() => setActiveSlide(idx)}
                        aria-label={`切换到第 ${idx + 1} 张照片`}
                      />
                    ))}
                  </div>
                  <span className="detail-media-counter">
                    {safeSlide + 1} / {imageCount}
                  </span>
                </>
              ) : null}
            </>
          ) : (
            <div className="detail-empty-emblem" aria-hidden="true">
              {initial}
            </div>
          )}
        </div>

        {/* 向上叠落的圆角内容区 */}
        <div className="detail-sheet">
          {error ? (
            <div className="error-box" style={{ marginBottom: 12 }}>
              {error}
            </div>
          ) : null}

          <div className="detail-title-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <StatusChip state={lens.state} />
              {lens.isExpiringSoon ? <span className="chip soon">即将到期</span> : null}
            </div>
            <span className="muted">
              {lens.cycleName}
              {hasImages ? ` · ${imageCount} 张照片` : ''}
            </span>
          </div>

          <h2 className="detail-name">{lens.name}</h2>
          <p className="detail-sub">
            {lens.brand} · {cycleText(lens.cycleUnit, lens.cycleValue)}
            {lens.colorScheme ? ` · ${lens.colorScheme}` : ''}
          </p>

          {/* 生命周期与到期时间轴卡片 */}
          <div className="card detail-timeline-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
              <div>
                <div style={{ fontSize: 12, color: 'var(--mm-ink-3)' }}>到期日</div>
                <div className="detail-expiry-date">
                  {lens.expiryDate ? formatDate(lens.expiryDate) : '未设置'}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div
                  style={{
                    fontSize: 15,
                    fontWeight: 680,
                    fontVariantNumeric: 'tabular-nums',
                    color:
                      tone === 'danger'
                        ? 'var(--mm-danger)'
                        : tone === 'warning'
                          ? 'var(--mm-warning)'
                          : 'var(--mm-ink-2)',
                  }}
                >
                  {remainingText(lens.daysRemaining)}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--mm-ink-3)', marginTop: 2 }}>
                  {SOURCE_TEXT[lens.expirySource] ?? ''}
                </div>
              </div>
            </div>

            {timeline ? (
              <>
                <div className="detail-timeline-track" aria-hidden="true">
                  <div
                    className={`detail-timeline-fill ${timeline.toneClass}`}
                    style={{ width: `${timeline.percent}%` }}
                  />
                </div>
                <div className="detail-timeline-ends">
                  <span>{timeline.startLabel}</span>
                  <span
                    style={{
                      color: timeline.toneClass === 'expired' ? 'var(--mm-danger)' : undefined,
                      fontWeight: timeline.toneClass === 'expired' ? 600 : undefined,
                    }}
                  >
                    {timeline.endLabel}
                  </span>
                </div>
              </>
            ) : null}
          </div>

          {/* 镜片参数：全空时收起为紧凑引导条，有值时 3 列规格卡片 */}
          <section className="section" style={{ marginTop: 18 }}>
            <div className="section-head">
              <h2>镜片参数</h2>
              {filledSpecCount > 0 ? (
                <span className="muted">已填 {filledSpecCount}/6</span>
              ) : null}
            </div>

            {filledSpecCount === 0 ? (
              lens.status !== 'discarded' ? (
                <button
                  type="button"
                  className="spec-empty-bar"
                  onClick={() => push({ name: 'lens-form', id: lens.id })}
                >
                  <span>尚未填写直径、含水量、基弧与度数</span>
                  <span className="spec-empty-cta">
                    去补充
                    <ChevronRight size={14} />
                  </span>
                </button>
              ) : (
                <div className="card card-pad">
                  <span className="muted">未记录镜片参数</span>
                </div>
              )
            ) : (
              <div className="spec-grid-3">
                {SPEC_FIELDS.map((field) => {
                  const value = lens.lensSpecs[field.key]
                  const empty = value === undefined || value === null || Number.isNaN(value)
                  return (
                    <div
                      className={`spec-chip-card ${empty ? 'is-empty' : ''}`}
                      key={field.key}
                    >
                      <span>{field.label}</span>
                      <strong>{empty ? '—' : `${value}${field.suffix ?? ''}`}</strong>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          {/* 记录信息（自然语言表达，不暴露数据库术语） */}
          <section className="section" style={{ marginBottom: 8 }}>
            <div className="section-head">
              <h2>记录信息</h2>
            </div>
            <div className="card">
              <div className="kv">
                <span className="kv-key">使用周期</span>
                <span className="kv-value">
                  {lens.cycleName}（{cycleText(lens.cycleUnit, lens.cycleValue)}）
                </span>
              </div>
              <div className="kv">
                <span className="kv-key">颜色方案</span>
                <span className="kv-value">{lens.colorScheme || '未填写'}</span>
              </div>
              <div className="kv">
                <span className="kv-key">开封状态</span>
                <span className="kv-value">{openStateText(lens)}</span>
              </div>
              <div className="kv">
                <span className="kv-key">包装有效期</span>
                <span className="kv-value">
                  {lens.packageExpiryDate ? formatDate(lens.packageExpiryDate) : '未填写'}
                </span>
              </div>
              <div className="kv">
                <span className="kv-key">备注</span>
                <span className="kv-value" style={{ maxWidth: '62%' }}>
                  {lens.note || '—'}
                </span>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* 固定通栏底栏：左侧弱化删除，右侧按状态突出主操作 */}
      <div className="detail-footer">
        <button
          type="button"
          className="detail-footer-delete"
          onClick={() => setDeleteDialog(true)}
          aria-label="删除这条记录"
          title="删除这条记录"
        >
          <Trash2 size={17} strokeWidth={1.9} />
        </button>

        {lens.status === 'discarded' ? (
          <Button
            variant="secondary"
            style={{ flex: 1 }}
            onClick={handleRestore}
            loading={busy}
          >
            <Undo2 size={15} style={{ marginRight: 6 }} />
            恢复为未开封
          </Button>
        ) : lens.status === 'unopened' ? (
          <>
            <Button
              variant="secondary"
              style={{ flex: 0.85 }}
              onClick={() => setDiscardDialog(true)}
            >
              丢弃
            </Button>
            <Button
              variant="primary"
              style={{ flex: 1.5 }}
              onClick={() => setOpenDialog(true)}
            >
              <CalendarCheck size={16} style={{ marginRight: 6 }} />
              标记开封
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="secondary"
              style={{ flex: 0.9 }}
              onClick={() => push({ name: 'lens-form', id: lens.id })}
            >
              <Pencil size={15} style={{ marginRight: 6 }} />
              编辑
            </Button>
            <Button
              variant="danger"
              style={{ flex: 1.4 }}
              onClick={() => setDiscardDialog(true)}
            >
              标记丢弃
            </Button>
          </>
        )}
      </div>

      {/* 开封日期确认 */}
      <Dialog open={openDialog} onOpenChange={setOpenDialog}>
        <DialogContent
          title="标记开封"
          description="确认开封日期后，会按所选周期计算使用到期日，并重新安排提醒。"
        >
          <div style={{ marginTop: 14 }}>
            <div className="field-label">开封日期</div>
            <button type="button" className="sheet-field" onClick={() => setOpenCalendar(true)}>
              <CalendarDays size={16} strokeWidth={1.8} />
              <span>{openedDate ? formatDate(dateToISO(openedDate)) : '选择日期'}</span>
              <ChevronDown size={16} strokeWidth={1.8} style={{ marginLeft: 'auto', color: 'var(--mm-ink-3)' }} />
            </button>
          </div>
          <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
            <Button variant="secondary" style={{ flex: 1 }} onClick={() => setOpenDialog(false)}>
              取消
            </Button>
            <Button style={{ flex: 1 }} loading={busy} onClick={handleOpen} disabled={!openedDate}>
              确认开封
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* 日期选择用独立弹层，避免日历在小弹窗里被裁切 */}
      <Dialog open={openCalendar} onOpenChange={setOpenCalendar}>
        <DialogContent title="选择开封日期" description="不能晚于今天">
          <div style={{ display: 'flex', justifyContent: 'center', marginTop: 8 }}>
            <Calendar
              value={openedDate}
              onChange={(next) => {
                setOpenedDate(next)
                setOpenCalendar(false)
              }}
              locale="zh-CN"
              maxDate={new Date()}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', marginTop: 8 }}>
            <Button
              variant="secondary"
              onClick={() => {
                setOpenedDate(isoToDate(todayISO()))
                setOpenCalendar(false)
              }}
            >
              选择今天
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={discardDialog}
        onOpenChange={setDiscardDialog}
        title="标记为已丢弃？"
        description="丢弃后不再计入使用中、未开封和已过期统计，也不再安排到期提醒。之后可以恢复为未开封。"
        confirmText="确认丢弃"
        danger
        busy={busy}
        onConfirm={handleDiscard}
      />

      <ConfirmDialog
        open={deleteDialog}
        onOpenChange={setDeleteDialog}
        title="删除这条美瞳记录？"
        description="记录和它的照片会一起删除，此操作不可恢复。如果只是想停用，建议改为「丢弃」。"
        confirmText="删除"
        danger
        busy={busy}
        onConfirm={handleDelete}
      />

      {/* 全屏直接看图灯箱：黑底沉浸、无弹窗外壳、支持左右滑动/按键切图、轻点或下滑关闭 */}
      {previewIndex !== null && imageCount > 0 ? (
        <div className="lightbox-overlay" role="dialog" aria-modal="true" aria-label="图片预览">
          <div className="lightbox-top">
            {imageCount > 1 ? (
              <span className="lightbox-counter">
                {previewIndex + 1} / {imageCount}
              </span>
            ) : (
              <span />
            )}
            <button
              type="button"
              className="lightbox-close"
              onClick={() => setPreviewIndex(null)}
              aria-label="关闭预览"
            >
              <X size={20} strokeWidth={2} />
            </button>
          </div>

          <div
            className={`lightbox-stage ${lightboxDragging ? 'is-dragging' : ''}`}
            onPointerDown={onLightboxPointerDown}
            onPointerMove={onLightboxPointerMove}
            onPointerUp={(event) => finishLightboxPointer(event, false)}
            onPointerCancel={(event) => finishLightboxPointer(event, true)}
          >
            <div
              className="lightbox-track"
              style={{
                transform: `translate3d(calc(-${previewIndex * 100}% + ${lightboxDrag}px), 0, 0)`,
              }}
            >
              {imageSources.map((image, idx) => (
                <div key={image.id} className="lightbox-slide">
                  <img src={image.src} alt={`${lens.name} 原图 ${idx + 1}`} draggable={false} />
                </div>
              ))}
            </div>
          </div>

          {imageCount > 1 ? (
            <>
              <button
                type="button"
                className="detail-nav-arrow prev"
                aria-label="上一张"
                onClick={() => {
                  const nextIdx = (previewIndex - 1 + imageCount) % imageCount
                  setPreviewIndex(nextIdx)
                  setActiveSlide(nextIdx)
                }}
              >
                <ChevronLeft size={20} strokeWidth={2.2} />
              </button>
              <button
                type="button"
                className="detail-nav-arrow next"
                aria-label="下一张"
                onClick={() => {
                  const nextIdx = (previewIndex + 1) % imageCount
                  setPreviewIndex(nextIdx)
                  setActiveSlide(nextIdx)
                }}
              >
                <ChevronRight size={20} strokeWidth={2.2} />
              </button>
              <div className="lightbox-dots">
                {imageSources.map((image, idx) => (
                  <button
                    key={image.id}
                    type="button"
                    className={`lightbox-dot ${idx === previewIndex ? 'active' : ''}`}
                    onClick={() => {
                      setPreviewIndex(idx)
                      setActiveSlide(idx)
                    }}
                    aria-label={`查看第 ${idx + 1} 张`}
                  />
                ))}
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
