/* DSH 0.2.2-rc.5 browser entry: lazy CJS factory, no host imports or network.
 * The exact file is shipped as ./client, not an independent web application.
 */
window.__ModuleLoader__.load({
  id: 'dsh-multimodel-supervisor',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const kinds = {
      multimodel_status: 'roles', multimodel_plan: 'plan', multimodel_execute: 'run',
      multimodel_usage: 'usage', multimodel_dashboard: 'dashboard',
    }
    const titles = { roles: '模型角色', plan: '任务计划', run: '执行与审核', usage: '用量与成本', dashboard: '多模型监工' }
    const statusLabels = {
      ready: '配置就绪', unconfigured: '待配置', preview: '计划预览', planned: '已规划',
      approved: '已通过', revise: '需要返工', blocked: '未通过', needs_lead: '需主模型处理',
      running: '执行中', cancelled: '已取消', failed: '执行失败', none: '暂无执行',
      unconfirmed: '结论未确认', not_started: '未启动', reported: '已报告', partial: '部分覆盖',
      unknown: '未知', estimated: '估算',
    }
    const roleLabels = { worker: '执行模型', reviewer: '独立审查', integration: '整体验收' }
    const text = (v, max = 200) => typeof v === 'string' && v.length <= max
    const obj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
    const num = v => typeof v === 'number' && Number.isFinite(v) && v >= 0
    const integer = v => num(v) && Number.isSafeInteger(v)
    const all = (v, limit, check) => Array.isArray(v) && v.length <= limit && v.every(check)
    const optional = (v, check) => v === undefined || check(v)
    const route = v => obj(v) && text(v.provider) && text(v.model)
    const knownStatus = v => typeof v === 'string' && Object.hasOwn(statusLabels, v)
    const review = v => obj(v) && ['approved', 'revise', 'blocked'].includes(v.decision) && text(v.summary)
      && all(v.issues, 2, x => text(x, 150)) && all(v.evidence, 2, x => text(x, 150))
      && integer(v.issueCount) && integer(v.evidenceCount) && v.issueCount >= v.issues.length && v.evidenceCount >= v.evidence.length
    const attempt = v => obj(v) && integer(v.attempt) && v.attempt >= 1 && v.attempt <= 6
      && ['approved', 'revise', 'blocked'].includes(v.status) && optional(v.review, review) && optional(v.failure, text)
    const task = v => obj(v) && text(v.id, 32) && text(v.title, 120) && text(v.worker, 32) && route(v) && text(v.batchId, 32)
      && ['planned', 'approved', 'blocked', 'unconfirmed', 'not_started'].includes(v.status)
      && ['auto', 'manual'].includes(v.routing) && optional(v.taskType, x => text(x, 32))
      && optional(v.difficulty, x => text(x, 32)) && optional(v.scope, text) && optional(v.failure, text)
      && all(v.attempts, 6, attempt)
    const roles = v => obj(v) && typeof v.ready === 'boolean' && optional(v.lead, route) && optional(v.reviewer, route)
      && all(v.workers, 12, w => route(w) && text(w.id, 32) && all(w.capabilities, 6, c => text(c, 32)) && text(w.maxDifficulty, 32))
      && integer(v.maxTasks) && v.maxTasks <= 12 && integer(v.maxParallel) && v.maxParallel <= 4
      && integer(v.maxRevisions) && v.maxRevisions <= 5 && integer(v.configuredPrices)
      && ['USD', 'CNY'].includes(v.pricingCurrency)
    const usageCounts = v => obj(v) && ['activations', 'reportedCalls', 'observedCalls', 'pricedCalls'].every(k => integer(v[k]))
      && ['unknown', 'partial', 'reported'].includes(v.usageCoverage) && ['unknown', 'partial', 'estimated'].includes(v.costCoverage)
      && v.pricedCalls <= v.reportedCalls && v.reportedCalls <= v.observedCalls
      && ['accountedTokens', 'totalTokens', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'].every(k => optional(v[k], integer))
      && optional(v.estimatedCost, num)
    const usage = v => obj(v) && knownStatus(v.status) && ['USD', 'CNY'].includes(v.currency)
      && usageCounts(v.totals) && all(v.byModel, 13, x => route(x) && usageCounts(x))
      && all(v.byRole, 3, x => obj(x) && text(x.role, 32) && Object.hasOwn(roleLabels, x.role) && usageCounts(x))
      && all(v.byTask, 12, x => obj(x) && text(x.taskId, 32) && usageCounts(x))
    function validView(v, kind) {
      const viewStatuses = { roles: ['ready', 'unconfigured'], plan: ['preview'], run: ['approved', 'needs_lead'],
        usage: ['none', 'running', 'approved', 'needs_lead', 'cancelled', 'failed'], dashboard: ['none', 'running', 'approved', 'needs_lead', 'cancelled', 'failed'] }
      return obj(v) && v.version === 1 && v.kind === kind && viewStatuses[kind]?.includes(v.status)
        && all(v.tasks, 12, task) && new Set(v.tasks.map(t => t.id)).size === v.tasks.length
        && optional(v.plannedTasks, n => integer(n) && n <= 12 && n >= v.tasks.length)
        && (!['plan', 'run'].includes(kind) || integer(v.plannedTasks))
        && optional(v.roles, roles) && optional(v.reviewer, route) && optional(v.usage, usage)
        && optional(v.audit, a => obj(a) && optional(a.review, review) && optional(a.failure, text))
        && (!['roles', 'dashboard'].includes(kind) || Boolean(v.roles))
        && (kind !== 'run' || Boolean(v.usage))
        && (kind !== 'usage' || v.status === 'none' || Boolean(v.usage))
    }

    const styles = {
      shell: { padding: 14, border: '1px solid color-mix(in srgb,currentColor 19%,transparent)', borderRadius: 12, color: 'inherit', fontSize: 13, lineHeight: 1.55, overflowWrap: 'anywhere' },
      row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' },
      grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,145px),1fr))', gap: 8, margin: '12px 0' },
      item: { minWidth: 0, padding: 10, borderRadius: 8, border: '1px solid color-mix(in srgb,currentColor 14%,transparent)', background: 'color-mix(in srgb,currentColor 4%,transparent)' },
      muted: { opacity: 0.77, fontSize: 12 },
      tabs: { display: 'flex', flexWrap: 'wrap', gap: 6, margin: '12px 0' },
      button: { font: 'inherit', color: 'inherit', cursor: 'pointer', border: '1px solid color-mix(in srgb,currentColor 20%,transparent)', background: 'transparent', borderRadius: 7, padding: '6px 10px' },
      section: { marginTop: 12 },
      badge: { display: 'inline-block', fontSize: 11, borderRadius: 20, border: '1px solid color-mix(in srgb,currentColor 20%,transparent)', padding: '2px 8px', whiteSpace: 'nowrap' },
      summary: { cursor: 'pointer', fontWeight: 600, marginTop: 8 },
      metric: { fontSize: 22, lineHeight: 1.4, fontWeight: 650, fontVariantNumeric: 'tabular-nums' },
    }
    const label = s => statusLabels[s] ?? '未知'
    const format = n => n === undefined ? '未知' : n.toLocaleString('zh-CN')
    const money = (n, currency) => n === undefined ? '未知' : (currency === 'CNY' ? '¥' : '$') + (n > 0 && n < 0.000001 ? n.toExponential(2) : n.toLocaleString('zh-CN', { maximumFractionDigits: 6 }))
    const muted = value => h('div', { style: styles.muted }, value)
    const badge = status => h('span', { style: { ...styles.badge,
      background: status === 'approved' || status === 'ready' ? 'rgba(34,197,94,.12)'
        : ['blocked', 'failed', 'needs_lead'].includes(status) ? 'rgba(234,88,12,.12)' : 'color-mix(in srgb,currentColor 5%,transparent)' },
    }, label(status))
    const metric = (name, value, detail) => h('div', { style: styles.item, key: name }, muted(name),
      h('div', { style: styles.metric }, value), detail ? muted(detail) : null)
    const routeText = r => r ? `${r.provider} / ${r.model}` : '尚未配置'
    function rolePanel(view) {
      const r = view.roles
      if (!r) return muted('此记录未包含角色配置。')
      return h('div', null,
        h('div', { style: styles.grid },
          h('div', { style: styles.item }, h('strong', null, 'Lead · 主模型'), muted(routeText(r.lead))),
          h('div', { style: styles.item }, h('strong', null, 'Reviewer · 审核'), muted(routeText(r.reviewer)))),
        h('div', { style: styles.row }, h('strong', null, `Worker · ${r.workers.length} 个`), badge(r.ready ? 'ready' : 'unconfigured')),
        h('div', { style: styles.grid }, r.workers.map(w => h('div', { key: w.id, style: styles.item },
          h('strong', null, w.id), muted(routeText(w)), muted(w.capabilities.length ? w.capabilities.join(' · ') : '手动分配'),
          muted(`最高难度：${w.maxDifficulty}`)))),
        muted(`任务上限 ${r.maxTasks} · 并发上限 ${r.maxParallel} · 额外返工 ${r.maxRevisions} · ${r.configuredPrices} 条价格 (${r.pricingCurrency})`),
        muted('角色和价格在 DSH 配置中修改；配置就绪并不表示模型在线。'))
    }
    function reviewPanel(v) {
      if (!v) return muted('无已确认的审核结论。')
      return h('div', null, h('div', { style: styles.row }, badge(v.decision), muted(v.summary)),
        ...[['问题', v.issues, v.issueCount], ['证据', v.evidence, v.evidenceCount]].map(([name, items, count]) =>
          h('div', { key: name, style: styles.section }, h('strong', null, `${name} · ${count} 项`),
            items.length ? h('ul', { style: { paddingInlineStart: 20, margin: '4px 0' } }, items.map((item, i) => h('li', { key: i }, item))) : muted('无'),
            count > items.length ? muted('仅展示前两项摘要，完整信息见原生工具结果。') : null)))
    }
    function taskPanel(view, filter, setFilter) {
      const groups = new Map()
      for (const t of view.tasks) {
        if (filter !== 'all' && filter !== t.status) continue
        if (!groups.has(t.batchId)) groups.set(t.batchId, [])
        groups.get(t.batchId).push(t)
      }
      return h('div', null,
        h('div', { style: styles.row }, h('strong', null, '任务与审核'),
          h('label', null, '状态筛选 ', h('select', { value: filter, onChange: event => setFilter(event.target.value), style: styles.button, 'aria-label': '任务状态筛选' },
            h('option', { value: 'all' }, '全部'), ...['planned', 'approved', 'blocked', 'unconfirmed', 'not_started'].map(s => h('option', { key: s, value: s }, label(s)))))),
        view.reviewer ? muted(`独立审查：${routeText(view.reviewer)}`) : null,
        !groups.size ? muted('没有匹配的任务。') : null,
        (view.plannedTasks ?? view.tasks.length) > view.tasks.length ? muted(`另有 ${view.plannedTasks - view.tasks.length} 个计划任务未启动，未包含详细结果。`) : null,
        ...[...groups].map(([id, tasks]) => h('div', { key: id, style: styles.section },
          h('div', { style: { ...styles.muted, fontWeight: 600, marginBottom: 6 } }, `${id} · ${tasks.length} 项`),
          ...tasks.map(t => h('div', { key: t.id, style: { ...styles.item, marginBottom: 7 } },
            h('div', { style: styles.row }, h('strong', null, `${t.id} · ${t.title}`), badge(t.status)),
            muted(`${t.worker} · ${routeText(t)} · ${t.routing === 'auto' ? '自动路由' : '手动指定'}`),
            t.taskType ? muted(`${t.taskType} · ${t.difficulty}`) : null,
            t.scope ? muted(`范围：${t.scope}`) : null,
            t.failure ? muted(t.failure) : null,
            t.attempts.length ? h('details', null, h('summary', { style: styles.summary }, `查看 ${t.attempts.length} 轮执行 / 独立审核`),
              ...t.attempts.map(a => h('div', { key: a.attempt, style: { borderTop: '1px solid color-mix(in srgb,currentColor 15%,transparent)', marginTop: 8, paddingTop: 8 } },
                h('div', { style: styles.row }, h('strong', null, `第 ${a.attempt} 轮`), badge(a.status)), reviewPanel(a.review), a.failure ? muted(a.failure) : null))) : null)))),
        view.audit ? h('div', { style: { ...styles.item, marginTop: 12 } }, h('strong', null, '最终整体验收'), reviewPanel(view.audit.review), view.audit.failure ? muted(view.audit.failure) : null)
          : view.kind === 'run' || view.kind === 'dashboard' ? muted('尚无最终整体验收结论。') : null)
    }
    function usagePanel(view, grouping, setGrouping) {
      const u = view.usage
      if (!u) return muted('尚未记录执行用量。')
      const t = u.totals
      const groups = grouping === 'model' ? u.byModel : grouping === 'role' ? u.byRole : u.byTask
      return h('div', null,
        h('div', { style: styles.grid },
          metric('未缓存输入', format(t.inputTokens)), metric('输出', format(t.outputTokens)),
          metric('缓存读取', format(t.cacheReadTokens)), metric('缓存写入', format(t.cacheWriteTokens))),
        muted(`已记录 ${t.reportedCalls}/${t.observedCalls} 次结算事件 · ${t.pricedCalls} 次可估价 · ${label(t.usageCoverage)} / ${label(t.costCoverage)}`),
        h('div', { style: { ...styles.tabs, marginTop: 10 } }, ...[['model', '按模型'], ['role', '按角色'], ['task', '按任务']].map(([id, title]) =>
          h('button', { type: 'button', key: id, onClick: () => setGrouping(id), 'aria-pressed': grouping === id, style: { ...styles.button, fontWeight: grouping === id ? 700 : 400, background: grouping === id ? 'color-mix(in srgb,currentColor 9%,transparent)' : 'transparent' } }, title))),
        groups.length ? h('div', null, ...groups.map((row, i) => h('div', { key: i, style: { ...styles.item, marginBottom: 6 } },
          h('div', { style: styles.row }, h('strong', null, grouping === 'model' ? routeText(row) : grouping === 'role' ? roleLabels[row.role] : row.taskId),
            h('span', null, money(row.estimatedCost, u.currency))),
          muted(`${format(row.accountedTokens)} 个已报告 Token · ${label(row.usageCoverage)} · 费用${label(row.costCoverage)}`)))) : muted('没有该分组的用量统计。'),
        muted('仅委派子会话已报告计数；父会话 Lead 规划不计。费用按配置单价估算，不代表账单。'))
    }
    function Card({ toolName, phase, block, inspect }) {
      const kind = kinds[toolName], title = titles[kind] ?? '多模型监工'
      const [tab, setTab] = React.useState(null)
      const [filter, setFilter] = React.useState('all')
      const [grouping, setGrouping] = React.useState('model')
      const view = phase === 'result' && !block?.isError && validView(block?.meta, kind) ? block.meta : null
      const head = content => h('div', { style: styles.row }, h('strong', { style: { fontSize: 15 } }, title),
        inspect ? h('button', { type: 'button', style: styles.button, onClick: inspect }, '查看原生记录') : null, content)
      if (!view) {
        const message = phase === 'preparing' ? '准备调用…' : phase === 'start' ? '等待原生工具结果…'
          : block?.isError ? '调用未成功，请查看原生记录；不能认定为通过。' : '没有可识别的管理数据，请查看原生工具结果。'
        return h('section', { style: styles.shell, 'aria-label': title }, head(), muted(message))
      }
      const tabs = [
        ...(view.roles ? [['roles', '模型角色']] : []),
        ...((view.tasks.length || ['plan', 'run', 'dashboard'].includes(kind)) ? [['tasks', '任务与审核']] : []),
        ...((view.usage || kind === 'usage') ? [['usage', '用量与成本']] : []),
      ]
      const visibleTab = tabs.some(([id]) => id === tab) ? tab : view.tasks.length ? 'tasks' : tabs[0]?.[0]
      const totals = view.usage?.totals
      const approved = view.tasks.filter(t => t.status === 'approved').length
      return h('section', { style: styles.shell, 'aria-label': title },
        head(badge(view.status)),
        (view.tasks.length || totals) ? h('div', { style: styles.grid },
          view.tasks.length ? metric('独立审核通过', `${approved}/${view.plannedTasks ?? view.tasks.length}`, kind === 'plan' ? '仅预览，尚未执行' : '按明确结论计数') : null,
          totals ? metric('已报告 Token', format(totals.accountedTokens), label(totals.usageCoverage)) : null,
          totals ? metric('估算费用', money(totals.estimatedCost, view.usage.currency), label(totals.costCoverage)) : null) : null,
        tabs.length > 1 ? h('div', { style: styles.tabs, 'aria-label': '管理视图' }, ...tabs.map(([id, name]) =>
          h('button', { type: 'button', key: id, onClick: () => setTab(id), 'aria-pressed': visibleTab === id,
            style: { ...styles.button, background: visibleTab === id ? 'color-mix(in srgb,currentColor 9%,transparent)' : 'transparent', fontWeight: visibleTab === id ? 700 : 400 } }, name))) : null,
        visibleTab === 'roles' ? rolePanel(view) : visibleTab === 'tasks' ? taskPanel(view, filter, setFilter) : visibleTab === 'usage' ? usagePanel(view, grouping, setGrouping) : muted('暂无数据。'))
    }
    function apply(ctx) {
      for (const key of Object.keys(kinds)) {
        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({ name: 'tool.call.toolview', key }, Card))
      }
    }
    return { apply, inject: ['slots'] }
  },
})
