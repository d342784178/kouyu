'use client'

/**
 * 付费用量管理后台视图（纯中文，面向 PC，不接多语言目录）。
 * 视觉沿用 Dawn Chapter 的纸面 / 发丝线 / 衬线数字语汇，不做常规后台模板配色。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from '@/i18n/navigation'
import type { AdminOverview, AdminUserList, AdminUserRow, AdminUserSort } from '@/lib/admin/queries'

interface Props {
  initialOverview: AdminOverview
  initialUsers: AdminUserList
}

const PAGE_SIZE = 7

function fmt(n: number): string {
  return Math.round(n).toLocaleString('zh-CN')
}

function fmtCompact(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(2) + 'M'
  if (n >= 10_000) return (n / 1_000).toFixed(1) + 'k'
  return fmt(n)
}

export default function AdminClient({ initialOverview, initialUsers }: Props) {
  const [overview] = useState(initialOverview)
  const [users, setUsers] = useState(initialUsers.users)
  const [total, setTotal] = useState(initialUsers.total)
  const [page, setPage] = useState(initialUsers.page)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('all')
  const [sort, setSort] = useState<AdminUserSort>('calls')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState<AdminUserRow | null>(null)
  const [banReason, setBanReason] = useState('')
  const [quotaEditing, setQuotaEditing] = useState<AdminUserRow | null>(null)
  const [quotaForm, setQuotaForm] = useState({ llmTokens: '', ttsChars: '', asrSeconds: '' })
  const [grantEditing, setGrantEditing] = useState<AdminUserRow | null>(null)
  const [grantForm, setGrantForm] = useState({ capability: 'llm', amount: '', expiresAtDays: '', reason: '' })
  const [submitting, setSubmitting] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = useCallback(async (next: { q: string; status: string; sort: AdminUserSort; page: number }) => {
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams({
        q: next.q,
        status: next.status,
        sort: next.sort,
        page: String(next.page),
        days: '30',
      })
      const res = await fetch(`/api/admin/users?${params.toString()}`, { cache: 'no-store' })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error || `加载失败 (${res.status})`)
      }
      const body = (await res.json()) as { data: AdminUserList }
      setUsers(body.data.users)
      setTotal(body.data.total)
      setPage(body.data.page)
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => void load({ q, status, sort, page: 1 }), 220)
    return () => { if (timerRef.current) clearTimeout(timerRef.current) }
  }, [q, status, sort, load])

  async function submitBan() {
    if (!pending || submitting) return
    setSubmitting(true)
    setError('')
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(pending.id)}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ banned: true, banReason: banReason || '管理员禁用' }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error || `操作失败 (${res.status})`)
      }
      setPending(null)
      setBanReason('')
      await load({ q, status, sort, page })
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
    } finally {
      setSubmitting(false)
    }
  }

  async function unban(row: AdminUserRow) {
    if (submitting) return
    setSubmitting(true)
    setError('')
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(row.id)}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ banned: false }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error || `操作失败 (${res.status})`)
      }
      await load({ q, status, sort, page })
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
    } finally {
      setSubmitting(false)
    }
  }

  async function submitQuota() {
    if (!quotaEditing || submitting) return
    const body: Record<string, number | null> = {}
    for (const [key, raw] of Object.entries(quotaForm)) {
      const trimmed = raw.trim()
      const value = trimmed === '' ? null : Number(trimmed)
      if (value !== null && (!Number.isInteger(value) || value < 0 || value > 1_000_000)) {
        setError('额度须为 0–1000000 的整数，留空为不限额')
        return
      }
      body[key] = value
    }
    setSubmitting(true)
    setError('')
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(quotaEditing.id)}/quota`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error || `设置失败 (${res.status})`)
      }
      setQuotaEditing(null)
      await load({ q, status, sort, page })
    } catch (e) {
      setError(e instanceof Error ? e.message : '设置失败')
    } finally {
      setSubmitting(false)
    }
  }

  async function submitGrant() {
    if (!grantEditing || submitting) return
    const amount = Number(grantForm.amount.trim())
    if (!Number.isInteger(amount) || amount <= 0 || amount > 1_000_000) {
      setError('数量须为 1–1000000 的整数')
      return
    }
    const trimmedDays = grantForm.expiresAtDays.trim()
    const expiresAtDays = trimmedDays === '' ? null : Number(trimmedDays)
    if (expiresAtDays !== null && (!Number.isInteger(expiresAtDays) || expiresAtDays < 1 || expiresAtDays > 365)) {
      setError('有效期须为 1–365 天，留空为不过期')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(grantEditing.id)}/grants`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          capability: grantForm.capability,
          amount,
          expiresAtDays,
          reason: grantForm.reason.trim() || null,
        }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error || `发放失败 (${res.status})`)
      }
      setGrantEditing(null)
      setGrantForm({ capability: 'llm', amount: '', expiresAtDays: '', reason: '' })
      await load({ q, status, sort, page })
    } catch (e) {
      setError(e instanceof Error ? e.message : '发放失败')
    } finally {
      setSubmitting(false)
    }
  }

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const stats = [
    { label: '付费调用总次数', value: fmt(overview.calls), unit: '次' },
    { label: 'LLM Token', value: fmtCompact(overview.llmTokens), unit: '' },
    { label: 'TTS 合成字符', value: fmtCompact(overview.ttsChars), unit: '' },
    { label: 'ASR / 评估音频', value: fmt(overview.audioSeconds), unit: '秒' },
    { label: '活跃付费用户', value: fmt(overview.activeUsers), unit: '人' },
  ]

  return (
    <div className="font-sans text-[14px] leading-relaxed text-text-body">
      <header className="flex flex-wrap items-start justify-between gap-5 border-b border-hairline pb-6">
        <div>
          <div className="mb-1.5 text-[12px] tracking-[0.08em] text-muted">语习集 · 管理后台</div>
          <h1 className="font-serif text-[24px] font-medium text-ink">付费用量统计</h1>
          <p className="mt-1.5 text-[13px] text-muted">
            按用户查看模型对话、批改、TTS 与 ASR 的使用情况；禁用后清除会话并阻止再次登录。
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <span className="rounded-full bg-chip px-3 py-1 text-[12px] text-text-body">仅管理员可见</span>
          <span className="rounded-full border border-hairline bg-card px-3 py-1 text-[12px]">近 30 天</span>
          <Link href="/" className="text-[12px] text-muted hover:text-ink">返回主页</Link>
        </div>
      </header>

      <div className="my-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        {stats.map((s) => (
          <div key={s.label} className="rounded-xl border border-hairline bg-card px-4 py-3.5 shadow-paper">
            <div className="text-[12px] text-muted">{s.label}</div>
            <div className="mt-1 font-serif text-[24px] font-medium leading-tight text-ink tabular-nums">
              {s.value}{s.unit && <span className="ml-1 text-[12px] font-normal text-faint">{s.unit}</span>}
            </div>
          </div>
        ))}
      </div>

      <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="font-serif text-[17px] font-medium text-ink">用户用量</h2>
        <span className="text-[12px] text-muted tabular-nums" aria-live="polite">共 {total} 位用户</span>
      </div>

      <div className="mb-3.5 flex flex-wrap items-center gap-2.5">
        <input
          className="w-[240px] max-w-full rounded-lg border border-line-strong bg-card px-3 py-1.5 text-[13px] outline-none focus:border-ink"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="搜索邮箱或昵称"
          aria-label="搜索邮箱或昵称"
        />
        <select
          className="rounded-lg border border-line-strong bg-card px-3 py-1.5 text-[13px] outline-none focus:border-ink"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          aria-label="按状态筛选"
        >
          <option value="all">全部状态</option>
          <option value="active">正常</option>
          <option value="banned">已禁用</option>
        </select>
        <select
          className="rounded-lg border border-line-strong bg-card px-3 py-1.5 text-[13px] outline-none focus:border-ink"
          value={sort}
          onChange={(e) => setSort(e.target.value as AdminUserSort)}
          aria-label="排序方式"
        >
          <option value="calls">按调用次数降序</option>
          <option value="tokens">按 LLM Token 降序</option>
          <option value="recent">按最近付费时间降序</option>
        </select>
        <span className="ml-auto text-[12px] text-muted">
          统计口径：本月 / 额度 · 调用次数 · LLM token · TTS 字符 · 一次性音频秒数
        </span>
      </div>

      {error && (
        <div role="alert" className="mb-3 rounded-lg border border-err/30 bg-err-tint px-3 py-2 text-[13px] text-err">
          {error}
        </div>
      )}
      {overview.usageWriteFailures.count > 0 && (
        <div className="mb-3 rounded-lg border border-hairline bg-peach-tint px-3 py-2 text-[12px] text-peach-ink">
          统计写入失败 {overview.usageWriteFailures.count} 次，账本可能不完整。
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-hairline bg-card shadow-paper">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] border-collapse text-left">
            <thead>
              <tr className="border-b border-hairline text-[12px] font-normal text-muted">
                <th className="px-3.5 py-3">用户</th>
                <th className="px-3.5 py-3">注册时间</th>
                <th className="px-3.5 py-3">最近付费</th>
                <th className="px-3.5 py-3 text-right">LLM Token</th>
                <th className="px-3.5 py-3 text-right">TTS 字符</th>
                <th className="px-3.5 py-3 text-right">音频秒数</th>
                <th className="px-3.5 py-3 text-right">调用次数</th>
                <th className="px-3.5 py-3">状态</th>
                <th className="px-3.5 py-3 text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className={'border-b border-hairline last:border-b-0 ' + (u.banned ? 'opacity-70' : '')}>
                  <td className="px-3.5 py-3 align-middle">
                    <div className="text-[13px] text-ink">{u.name}</div>
                    <div className="mt-0.5 text-[12px] text-muted">{u.email || '—'}</div>
                  </td>
                  <td className="px-3.5 py-3 text-[12px] text-muted">{u.createdAt?.slice(0, 10) || '—'}</td>
                  <td className="px-3.5 py-3 text-[13px] tabular-nums">{u.lastUsageAt?.slice(0, 16).replace('T', ' ') || '—'}</td>
                  <td className="px-3.5 py-3 text-right text-[13px] tabular-nums">
                    <span
                      className={
                        u.quotaLlmTokens !== null && u.monthLlmTokens >= u.quotaLlmTokens + u.grantLlmTokens
                          ? 'text-err'
                          : ''
                      }
                    >
                      {fmtCompact(u.monthLlmTokens)} / {u.quotaLlmTokens === null ? '不限' : fmtCompact(u.quotaLlmTokens)}
                      {u.grantLlmTokens > 0 ? ` +${fmtCompact(u.grantLlmTokens)}` : ''}
                    </span>
                  </td>
                  <td className="px-3.5 py-3 text-right text-[13px] tabular-nums">
                    <span
                      className={
                        u.quotaTtsChars !== null && u.monthTtsChars >= u.quotaTtsChars + u.grantTtsChars
                          ? 'text-err'
                          : ''
                      }
                    >
                      {fmt(u.monthTtsChars)} / {u.quotaTtsChars === null ? '不限' : fmt(u.quotaTtsChars)}
                      {u.grantTtsChars > 0 ? ` +${fmt(u.grantTtsChars)}` : ''}
                    </span>
                  </td>
                  <td className="px-3.5 py-3 text-right text-[13px] tabular-nums">
                    <span
                      className={
                        u.quotaAsrSeconds !== null && u.monthAudioSeconds >= u.quotaAsrSeconds + u.grantAsrSeconds
                          ? 'text-err'
                          : ''
                      }
                    >
                      {fmt(u.monthAudioSeconds)} / {u.quotaAsrSeconds === null ? '不限' : fmt(u.quotaAsrSeconds)}
                      {u.grantAsrSeconds > 0 ? ` +${fmt(u.grantAsrSeconds)}` : ''}
                    </span>
                  </td>
                  <td className="px-3.5 py-3 text-right text-[13px] tabular-nums">{fmt(u.calls)}</td>
                  <td className="px-3.5 py-3">
                    <span className={
                      'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] ' +
                      (u.banned ? 'bg-err-tint text-err' : 'bg-ok-tint text-ok')
                    }>
                      <span className="h-1.5 w-1.5 rounded-full bg-current" />
                      {u.banned ? '已禁用' : '正常'}
                    </span>
                  </td>
                  <td className="px-3.5 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => {
                          setQuotaEditing(u)
                          setQuotaForm({
                            llmTokens: u.quotaLlmTokens === null ? '' : String(u.quotaLlmTokens),
                            ttsChars: u.quotaTtsChars === null ? '' : String(u.quotaTtsChars),
                            asrSeconds: u.quotaAsrSeconds === null ? '' : String(u.quotaAsrSeconds),
                          })
                        }}
                        className="rounded-lg border border-line-strong bg-card px-3 py-1.5 text-[12px] hover:border-ink disabled:opacity-50"
                      >
                        设额度
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => {
                          setGrantEditing(u)
                          setGrantForm({ capability: 'llm', amount: '', expiresAtDays: '', reason: '' })
                        }}
                        className="rounded-lg border border-line-strong bg-card px-3 py-1.5 text-[12px] hover:border-ink disabled:opacity-50"
                      >
                        发临时
                      </button>
                      {u.banned ? (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void unban(u)}
                          className="rounded-lg border border-line-strong bg-card px-3 py-1.5 text-[12px] hover:border-ink disabled:opacity-50"
                        >
                          恢复
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={submitting || u.role === 'admin'}
                          title={u.role === 'admin' ? '不能禁用管理员' : undefined}
                          onClick={() => setPending(u)}
                          className="rounded-lg border border-err/30 bg-err-tint px-3 py-1.5 text-[12px] text-err hover:border-err disabled:opacity-40"
                        >
                          禁用
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {users.length === 0 && !loading && (
                <tr><td colSpan={10} className="px-3.5 py-10 text-center text-[13px] text-muted">没有匹配的用户</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline px-3.5 py-3 text-[12px] text-muted">
          <span aria-live="polite">第 {page} / {pages} 页 · 每页 {PAGE_SIZE} 位{loading ? ' · 加载中…' : ''}</span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => void load({ q, status, sort, page: page - 1 })}
              className="rounded-lg border border-line-strong bg-card px-3 py-1.5 text-[12px] hover:border-ink disabled:opacity-40"
            >
              上一页
            </button>
            <button
              type="button"
              disabled={page >= pages || loading}
              onClick={() => void load({ q, status, sort, page: page + 1 })}
              className="rounded-lg border border-line-strong bg-card px-3 py-1.5 text-[12px] hover:border-ink disabled:opacity-40"
            >
              下一页
            </button>
          </div>
        </div>
      </div>

      {quotaEditing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-5" role="dialog" aria-modal="true" aria-labelledby="admin-quota-title">
          <div className="w-[420px] max-w-full rounded-2xl border border-line-strong bg-card p-6 shadow-paper">
            <h3 id="admin-quota-title" className="mb-2 text-[16px] font-medium text-ink">设置月度额度</h3>
            <p className="mb-3.5 text-[13px] leading-relaxed text-muted">
              <strong className="font-medium text-ink">{quotaEditing.name}（{quotaEditing.email || quotaEditing.id}）</strong>
              按自然月统计三维用量；留空为不限额，填 0 为禁止该维度。额度用完即拦截并提示前端。
            </p>
            {(
              [
                ['llmTokens', 'LLM Token 上限'],
                ['ttsChars', 'TTS 字符上限'],
                ['asrSeconds', '语音秒数上限'],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="mb-2.5">
                <label htmlFor={`admin-quota-${key}`} className="mb-1 block text-[12px] text-muted">{label}</label>
                <input
                  id={`admin-quota-${key}`}
                  type="number"
                  min={0}
                  max={1000000}
                  value={quotaForm[key]}
                  onChange={(e) => setQuotaForm((f) => ({ ...f, [key]: e.target.value }))}
                  placeholder="不限额"
                  className="w-full rounded-lg border border-line-strong bg-card px-3 py-2 text-[13px] outline-none focus:border-ink"
                />
              </div>
            ))}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => { setQuotaEditing(null); setError('') }}
                className="rounded-lg border border-line-strong bg-card px-3 py-1.5 text-[12px] hover:border-ink disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submitQuota()}
                className="rounded-lg border border-ink bg-ink px-3 py-1.5 text-[12px] text-card hover:opacity-90 disabled:opacity-50"
              >
                {submitting ? '处理中…' : '保存'}
              </button>
            </div>
          </div>
        </div>
      )}

      {grantEditing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-5" role="dialog" aria-modal="true" aria-labelledby="admin-grant-title">
          <div className="w-[420px] max-w-full rounded-2xl border border-line-strong bg-card p-6 shadow-paper">
            <h3 id="admin-grant-title" className="mb-2 text-[16px] font-medium text-ink">发放临时额度</h3>
            <p className="mb-3.5 text-[13px] leading-relaxed text-muted">
              <strong className="font-medium text-ink">{grantEditing.name}（{grantEditing.email || grantEditing.id}）</strong>
              临时额度优先于月度额度扣减，未用完可作废。
            </p>
            <div className="mb-2.5">
              <label htmlFor="admin-grant-cap" className="mb-1 block text-[12px] text-muted">维度</label>
              <select
                id="admin-grant-cap"
                value={grantForm.capability}
                onChange={(e) => setGrantForm((f) => ({ ...f, capability: e.target.value }))}
                className="w-full rounded-lg border border-line-strong bg-card px-3 py-2 text-[13px] outline-none focus:border-ink"
              >
                <option value="llm">LLM Token</option>
                <option value="tts">TTS 字符</option>
                <option value="asr">语音秒数</option>
              </select>
            </div>
            <div className="mb-2.5">
              <label htmlFor="admin-grant-amount" className="mb-1 block text-[12px] text-muted">数量</label>
              <input
                id="admin-grant-amount"
                type="number"
                min={1}
                max={1000000}
                value={grantForm.amount}
                onChange={(e) => setGrantForm((f) => ({ ...f, amount: e.target.value }))}
                placeholder="例如 50000"
                className="w-full rounded-lg border border-line-strong bg-card px-3 py-2 text-[13px] outline-none focus:border-ink"
              />
            </div>
            <div className="mb-2.5">
              <label htmlFor="admin-grant-expiry" className="mb-1 block text-[12px] text-muted">有效天数（留空为不过期）</label>
              <input
                id="admin-grant-expiry"
                type="number"
                min={1}
                max={365}
                value={grantForm.expiresAtDays}
                onChange={(e) => setGrantForm((f) => ({ ...f, expiresAtDays: e.target.value }))}
                placeholder="例如 30"
                className="w-full rounded-lg border border-line-strong bg-card px-3 py-2 text-[13px] outline-none focus:border-ink"
              />
            </div>
            <div className="mb-3">
              <label htmlFor="admin-grant-reason" className="mb-1 block text-[12px] text-muted">备注（可选）</label>
              <input
                id="admin-grant-reason"
                value={grantForm.reason}
                onChange={(e) => setGrantForm((f) => ({ ...f, reason: e.target.value }))}
                placeholder="例如 活动赠送 / 客服补偿"
                className="w-full rounded-lg border border-line-strong bg-card px-3 py-2 text-[13px] outline-none focus:border-ink"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => { setGrantEditing(null); setError('') }}
                className="rounded-lg border border-line-strong bg-card px-3 py-1.5 text-[12px] hover:border-ink disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submitGrant()}
                className="rounded-lg border border-ink bg-ink px-3 py-1.5 text-[12px] text-card hover:opacity-90 disabled:opacity-50"
              >
                {submitting ? '处理中…' : '发放'}
              </button>
            </div>
          </div>
        </div>
      )}

      {pending && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-5" role="dialog" aria-modal="true" aria-labelledby="admin-ban-title">
          <div className="w-[420px] max-w-full rounded-2xl border border-line-strong bg-card p-6 shadow-paper">
            <h3 id="admin-ban-title" className="mb-2 text-[16px] font-medium text-ink">禁用用户</h3>
            <p className="mb-3.5 text-[13px] leading-relaxed text-muted">
              将禁用 <strong className="font-medium text-ink">{pending.name}（{pending.email || pending.id}）</strong>：
              清除其全部登录会话，并阻止再次登录。此操作可随时恢复。
            </p>
            <label htmlFor="admin-ban-reason" className="mb-1.5 block text-[12px] text-muted">禁用原因（可选）</label>
            <textarea
              id="admin-ban-reason"
              value={banReason}
              onChange={(e) => setBanReason(e.target.value)}
              placeholder="例如：异常高频调用"
              className="min-h-[68px] w-full resize-y rounded-lg border border-line-strong bg-card px-3 py-2 text-[13px] outline-none focus:border-ink"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => { setPending(null); setBanReason('') }}
                className="rounded-lg border border-line-strong bg-card px-3 py-1.5 text-[12px] hover:border-ink disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submitBan()}
                className="rounded-lg border border-ink bg-ink px-3 py-1.5 text-[12px] text-card hover:opacity-90 disabled:opacity-50"
              >
                {submitting ? '处理中…' : '确认禁用'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
