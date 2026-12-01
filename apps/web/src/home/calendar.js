import { createDiaryNotebook } from './diary-notebook.js'

const element = (id) => document.getElementById(id)
const today = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
}).format(new Date())
let date = today
let month = date.slice(0, 7)
let dayLoad = 0
let monthLoad = 0
let activeTab = "calendar"
let calendarStarted = false
let lastRefreshAt = Date.now()
const working = new Set()

const DEFAULT_SOURCES = [
  { source_key: "special_dates", display_name: "纪念日与特殊日期" },
  { source_key: "memory", display_name: "记忆" },
  { source_key: "diary", display_name: "日记" },
  { source_key: "plans", display_name: "计划" },
  { source_key: "stars", display_name: "许愿星" },
]
let registeredSources = DEFAULT_SOURCES.slice()

const PLAN_STATE_LABELS = {
  planned: "计划中",
  active: "进行中",
  waiting: "等待",
  blocked: "受阻",
  done: "已完成",
  cancelled: "已取消",
}
const TIMING_LABELS = {
  early: "提前",
  on_time: "当日",
  late: "延后",
  same_day_late: "当日晚于约定时刻",
}
const AUTHOR_LABELS = {
  qiaosheng: "我",
  jiaming: "char",
  unknown: "作者待核实",
}
const RELATION_DOMAIN_LABELS = {
  plan_link: "关联计划",
  memory_relation: "关联记忆",
  i_revision_relation: "关联 I",
}

const pageParams = new URLSearchParams(location.search)
const returnSeason = pageParams.get("season")
const linkedDate = pageParams.get("date")
const linkedMonth = pageParams.get("month")
if (linkedDate && /^\d{4}-\d{2}-\d{2}$/.test(linkedDate)
    && Number.isFinite(Date.parse(linkedDate))
    && new Date(linkedDate).toISOString().slice(0,10) === linkedDate) {
  date = linkedDate
  month = date.slice(0,7)
} else if (linkedMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(linkedMonth)) {
  month = linkedMonth
  date = month === today.slice(0,7) ? today : month+"-01"
}
function syncMonthLink() {
  const backEl = element("back")
  if (!backEl) return
  const params = new URLSearchParams({month})
  if (["spring","summer","autumn","winter"].includes(returnSeason)) params.set("season",returnSeason)
  backEl.href = "/home/calendar.html?"+params
}
syncMonthLink()
function fmtLocalDay(iso) {
  if (!iso) return ""
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date(iso))
  } catch {
    return String(iso).slice(0, 10)
  }
}

function shanghaiDueParts(p) {
  const isDatetime =
    p?.due_precision === "datetime" || (typeof p?.due_at === "string" && p.due_at.includes("T"))
  if (isDatetime && p?.due_at) {
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Shanghai",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      }).formatToParts(new Date(p.due_at))
      const get = (t) => parts.find((x) => x.type === t)?.value || ""
      const d = `${get("year")}-${get("month")}-${get("day")}`
      const tm = `${get("hour")}:${get("minute")}`
      const sec = get("second") || "00"
      const fracMatch = /\.(\d{1,6})(?=[Zz]|[+-]\d{2}:\d{2}$)/.exec(p.due_at)
      const frac = fracMatch ? `.${fracMatch[1]}` : ""
      return { date: d, time: tm, second: sec, frac, allDay: false, initialDueAt: p.due_at }
    } catch {
      /* fallback below */
    }
  }
  const d = p?.deadline_date || (typeof p?.due_at === "string" ? p.due_at.slice(0, 10) : date)
  return { date: d, time: "", second: "00", frac: "", allDay: true, initialDueAt: p?.due_at ?? null }
}

async function request(url, options) {
  const res = await fetch("/api/v1/calendar/" + url, options)
  if (res.status === 401) {
    location.assign("/login")
    throw new Error("请重新登录。")
  }
  const data = res.ok ? await res.json() : await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(data.error?.message ?? "日历请求失败（HTTP " + res.status + "）")
    error.status = res.status
    error.code = data.error?.code
    error.detail = data.error?.detail
    throw error
  }
  return data
}

let calendarDirty = false
const diaryNotebook = createDiaryNotebook({
  request, element, fmtLocalDay, authorLabels: AUTHOR_LABELS,
  onMutated: () => { calendarDirty = true },
})

function drawDays(days) {
  const grid = element("grid")
  grid.replaceChildren()
  for (const [i, day] of days.entries()) {
    const button = document.createElement("button")
    if (i === 0)
      button.style.gridColumnStart = String(
        ((new Date(day.date + "T12:00:00Z").getUTCDay() + 6) % 7) + 1,
      )
    const head = document.createElement("span")
    head.className = "day-head"
    const num = document.createElement("span")
    num.textContent = String(Number(day.date.slice(-2)))
    head.append(num)
    const labels = []
    if (day.counts?.stars || day.hidden_written_stars) {
      const starIcon = document.createElement("span")
      starIcon.className = "cal-icon cal-icon-star"
      starIcon.setAttribute("aria-hidden", "true")
      starIcon.setAttribute("title", "许愿星")
      head.append(starIcon)
      labels.push((day.counts?.stars || day.hidden_written_stars) + "星")
    }
    if (day.counts?.diary) {
      const diaryIcon = document.createElement("span")
      diaryIcon.className = "cal-icon cal-icon-diary"
      diaryIcon.setAttribute("aria-hidden", "true")
      diaryIcon.setAttribute("title", "日记")
      head.append(diaryIcon)
      labels.push(day.counts.diary + "日记")
    }
    button.append(head)
    button.dataset.date = day.date
    button.setAttribute("aria-pressed", String(date === day.date))

    if (day.counts?.special_dates) {
      const m = document.createElement("small")
      m.textContent = "纪念日"
      m.className = "tag special"
      button.append(m)
      labels.push("纪念日")
    }
    const parts = []
    if (day.unbound_memories) parts.push(day.unbound_memories + "缺原文")
    else if (day.counts?.memory) parts.push(day.counts.memory + "记")
    if (day.counts?.plans) parts.push(day.counts.plans + "计")
    for (const src of registeredSources) {
      if (["special_dates", "memory", "diary", "plans", "stars"].includes(src.source_key)) continue
      const c = day.counts?.[src.source_key]
      if (c) parts.push(`${c}${src.display_name || src.source_key}`)
    }
    if (parts.length) {
      const m = document.createElement("small")
      m.textContent = parts.join(" ")
      if (day.unbound_memories) m.className = "warn"
      button.append(m)
      labels.push(parts.join(" "))
    }
    button.setAttribute("aria-label", day.date + (labels.length ? " " + labels.join(" ") : ""))
    button.onclick = () => {
      date = day.date
      drawDays(days)
      void loadDay()
    }
    grid.append(button)
  }
}

function renderPlanGapsBar(planGaps) {
  const host = element("plan-gaps")
  if (!host) return
  host.replaceChildren()
  if (!planGaps) return
  const missingCnt = Number(planGaps.missing_due_count || 0)
  const unlinkedCnt = Number(planGaps.unlinked_plan_buckets_count || 0)
  if (!missingCnt && !unlinkedCnt) return

  const summaryBits = []
  if (missingCnt > 0) summaryBits.push(`${missingCnt} 项历史计划待补日期`)
  if (unlinkedCnt > 0) summaryBits.push(`${unlinkedCnt} 只计划桶待补关联`)
  const det = document.createElement("details")
  const sum = document.createElement("summary")
  sum.textContent = summaryBits.join(" · ") + "（展开核对）"
  const box = document.createElement("div")
  let loaded = false
  let unlinkedAfter = null

  async function appendUnlinkedPage(listEl, moreBtn) {
    moreBtn.disabled = true
    try {
      const qs = new URLSearchParams({ limit: "50" })
      if (unlinkedAfter) qs.set("after", unlinkedAfter)
      const data = await request("plans/unlinked-buckets?" + qs)
      for (const b of data.items || []) {
        const p = document.createElement("p")
        p.className = "muted"
        p.textContent = `计划桶 ${b.memory_id} · ${b.title || "无标题"}${b.memory_date ? "（" + b.memory_date + "）" : ""}`
        listEl.append(p)
      }
      unlinkedAfter = data.next_cursor || null
      moreBtn.hidden = !data.has_more || !unlinkedAfter
      moreBtn.disabled = false
    } catch (err) {
      const p = document.createElement("p")
      p.className = "warn"
      p.textContent = err.message
      listEl.append(p)
      moreBtn.disabled = false
    }
  }

  det.addEventListener("toggle", async () => {
    if (!det.open || loaded) return
    loaded = true
    box.textContent = "正在读取待补列表…"
    try {
      const [missRes, unlRes] = await Promise.all([
        missingCnt > 0 ? request("plans/missing-due").catch((e) => ({ error: e.message })) : Promise.resolve(null),
        unlinkedCnt > 0 ? request("plans/unlinked-buckets?limit=50").catch((e) => ({ error: e.message })) : Promise.resolve(null),
      ])
      box.replaceChildren()
      if (missRes) {
        if (missRes.error) {
          const p = document.createElement("p"); p.className = "warn"; p.textContent = "待补日期计划读取失败：" + missRes.error
          box.append(p)
        } else {
          for (const pl of missRes.plans || []) {
            const p = document.createElement("p")
            p.className = "muted"
            p.textContent = `待补日期计划 ${pl.plan_id} · ${pl.title}（${PLAN_STATE_LABELS[pl.state] || pl.state}）`
            box.append(p)
          }
        }
      }
      if (unlRes) {
        if (unlRes.error) {
          const p = document.createElement("p"); p.className = "warn"; p.textContent = "待补关联桶读取失败：" + unlRes.error
          box.append(p)
        } else {
          const listEl = document.createElement("div")
          for (const b of unlRes.items || []) {
            const p = document.createElement("p")
            p.className = "muted"
            p.textContent = `计划桶 ${b.memory_id} · ${b.title || "无标题"}${b.memory_date ? "（" + b.memory_date + "）" : ""}`
            listEl.append(p)
          }
          box.append(listEl)
          unlinkedAfter = unlRes.next_cursor || null
          if (unlRes.has_more && unlinkedAfter) {
            const moreBtn = document.createElement("button")
            moreBtn.textContent = "加载更多待补关联桶"
            moreBtn.onclick = () => void appendUnlinkedPage(listEl, moreBtn)
            box.append(moreBtn)
          }
        }
      }
    } catch (err) {
      box.textContent = err.message
    }
  })
  det.append(sum, box)
  host.append(det)
}

async function loadMonth() {
  const epoch = ++monthLoad
  element("month").textContent = month.replace("-", " 年 ") + " 月"
  element("month-error").textContent = ""
  element("plan-gaps").replaceChildren()
  try {
    const res = await request("month?" + new URLSearchParams({ month }))
    if (epoch !== monthLoad) return
    if (Array.isArray(res.sources) && res.sources.length) {
      registeredSources = res.sources.map((s) => ({
        source_key: s.source_key,
        display_name: s.display_name || s.source_key,
      }))
    }
    drawDays(res.days)
    const problems = Object.entries(res.source_status || {})
      .filter(([, st]) => st !== "ready")
      .map(([k, st]) => `${k}：${res.source_errors?.[k] ?? st}`)
    if (problems.length) {
      element("month-error").textContent = "部分来源暂不可用或未配置：" + problems.join("；")
    }
    renderPlanGapsBar(res.plan_gaps)
  } catch (err) {
    if (epoch === monthLoad) element("month-error").textContent = err.message
  }
}

function makeGroup(title) {
  const section = document.createElement("section")
  section.className = "group"
  const h3 = document.createElement("h3")
  h3.textContent = title
  section.append(h3)
  return section
}

function renderSpecialDateCard(row) {
  const card = document.createElement("article")
  card.className = "card"
  const copy = document.createElement("div")
  const tag = document.createElement("span")
  tag.className = "tag special"
  tag.textContent = row.label || "特殊日期"
  const title = document.createElement("strong")
  title.textContent = row.title
  const sub = document.createElement("p")
  sub.className = "muted"
  sub.textContent = row.date_type === "anniversary"
    ? (row.can_start_today ? "今天可进入一起拆星交换流程" : "纪念日交换仅限现实当天发起")
    : "自定义特殊日期，可前往交换页面查看"
  copy.append(tag, title, sub)
  const actions = document.createElement("div")
  actions.className = "actions"
  if (row.target?.url) {
    const link = document.createElement("a")
    link.className = "btn-link"
    link.href = row.target.url
    link.target = "_blank"
    link.rel = "noopener"
    link.textContent = "前往交换"
    actions.append(link)
  }
  card.append(copy, actions)
  return card
}

function formatRelationItem(r) {
  const domLabel = RELATION_DOMAIN_LABELS[r.domain] || r.domain || "关联"
  const other = r.other || {}
  if (r.domain === "plan_link" && other.plan_id) {
    const st = PLAN_STATE_LABELS[other.state] || other.state || ""
    const dd = other.deadline_date ? " · " + other.deadline_date : ""
    return `${domLabel}：${other.title || other.plan_id}${st || dd ? `（${st}${dd}）` : ""}`
  }
  if (other.memory_id) {
    const relType = r.custom_label || r.relation_type || ""
    const dt = other.date ? `（${other.date}）` : ""
    return `${domLabel}${relType ? "[" + relType + "]" : ""}：${other.title || other.memory_id}${dt}`
  }
  if (other.item_id) {
    return `${domLabel}：${other.item_id}${other.revision ? " v" + other.revision : ""}${r.text ? " · " + r.text : ""}`
  }
  return `${domLabel}：${r.relation_type || r.relation_id || JSON.stringify(other)}`
}

function mergeFragmentedArray(target, incoming) {
  if (!Array.isArray(incoming)) return
  for (const item of incoming) {
    if (
      item &&
      typeof item === "object" &&
      item.partial_item === true &&
      target.length > 0 &&
      target[target.length - 1]?.partial_item === true &&
      target[target.length - 1]?.item_index === item.item_index
    ) {
      const prev = target[target.length - 1]
      if (typeof item.text === "string" && typeof prev.text === "string") {
        prev.text += item.text
      } else {
        for (const [k, v] of Object.entries(item)) {
          if (k === "partial_item" || k === "item_index" || k === "text_range") continue
          if (typeof v === "string" && typeof prev[k] === "string" && prev[k] !== v) {
            prev[k] += v
          }
        }
      }
      continue
    }
    target.push(item && typeof item === "object" ? { ...item } : item)
  }
}

function mergeSectionIntoBucket(merged, sec) {
  if (!sec || typeof sec !== "object") return
  // memory 段：兼容普通对象与 _put_fragmented 数组分片
  const memItems = Array.isArray(sec.memory) ? sec.memory : (sec.memory && typeof sec.memory === "object" ? [sec.memory] : [])
  for (const m of memItems) {
    if (!m || typeof m !== "object") continue
    if (typeof m.text === "string" && m.text) merged.textParts.push(m.text)
    for (const [k, v] of Object.entries(m)) {
      if (k !== "text" && k !== "partial_item" && k !== "item_index" && k !== "text_range" && v != null && merged.memory[k] == null) {
        merged.memory[k] = v
      }
    }
  }
  if (Array.isArray(sec.categories)) {
    for (const c of sec.categories) merged.categories.add(c)
  }
  // mood 段：兼容普通对象 {tags, text} 与默认 24KB 分页下 _put_fragmented 产生的数组分片 [{tags, text, partial_item: true, text_range}]
  const moodItems = Array.isArray(sec.mood) ? sec.mood : (sec.mood && typeof sec.mood === "object" ? [sec.mood] : [])
  for (const md of moodItems) {
    if (!md || typeof md !== "object") continue
    if (Array.isArray(md.tags)) {
      for (const t of md.tags) merged.mood.tags.add(t)
    }
    if (typeof md.text === "string" && md.text) merged.mood.textParts.push(md.text)
  }
  mergeFragmentedArray(merged.our_words, sec.our_words)
  mergeFragmentedArray(merged.recollections, sec.recollections)
  mergeFragmentedArray(merged.relations, sec.relations)
  mergeFragmentedArray(merged.source, sec.source)
  // keeps 段：M 真实 DTO 为 { marks: [...], active_keepers: [...] }，同时兼容数组或分片形式
  if (sec.keeps != null) {
    const keepEntries = Array.isArray(sec.keeps) ? sec.keeps : [sec.keeps]
    for (const entry of keepEntries) {
      if (!entry || typeof entry !== "object") continue
      if (Array.isArray(entry.marks) || Array.isArray(entry.active_keepers)) {
        if (Array.isArray(entry.marks)) merged.keepMarks.push(...entry.marks)
        if (Array.isArray(entry.active_keepers)) {
          for (const ak of entry.active_keepers) merged.activeKeepers.add(ak)
        }
      } else {
        merged.keepMarks.push(entry)
      }
    }
  }
  if (sec.retention != null) merged.retention = sec.retention
}

async function openMemoryDetail(mid, hostBox, fallbackRevision) {
  hostBox.replaceChildren()
  hostBox.hidden = false
  const loading = document.createElement("p")
  loading.className = "muted"
  loading.textContent = "正在读取完整记忆桶…"
  hostBox.append(loading)

  try {
    let cur = await request("memory/" + encodeURIComponent(mid))
    const merged = {
      memory: {},
      categories: new Set(),
      mood: { tags: new Set(), textParts: [] },
      our_words: [],
      recollections: [],
      relations: [],
      source: [],
      keepMarks: [],
      activeKeepers: new Set(),
      retention: null,
      textParts: [],
      sectionStatus: { ...(cur.section_status || {}) },
      sourceCount: Number(cur.source_count ?? 0),
      eventSourceStatus: cur.event_source_status ?? null,
      job: cur.source_binding_job ?? null,
    }
    mergeSectionIntoBucket(merged, cur.sections)
    while (!cur.complete && cur.next_cursor) {
      cur = await request(
        "memory/" + encodeURIComponent(mid) + "?" + new URLSearchParams({ cursor: cur.next_cursor }),
      )
      mergeSectionIntoBucket(merged, cur.sections)
      if (cur.section_status) Object.assign(merged.sectionStatus, cur.section_status)
      if (cur.event_source_status) merged.eventSourceStatus = cur.event_source_status
      if (typeof cur.source_count === "number") merged.sourceCount = cur.source_count
    }

    hostBox.replaceChildren()
    const meta = document.createElement("p")
    meta.className = "muted"
    const cats = [...merged.categories].join(" / ") || "无分类"
    const moodTags = [...merged.mood.tags].join("、")
    meta.textContent = `发生日：${merged.memory.memory_date || "未定"} · 分类：${cats}${moodTags ? " · 心情：" + moodTags : ""}`
    hostBox.append(meta)

    const body = document.createElement("div")
    body.className = "body-text"
    body.textContent = merged.textParts.join("") || "（无正文）"
    hostBox.append(body)

    const moodText = merged.mood.textParts.join("")
    if (moodText) {
      const mp = document.createElement("p")
      mp.className = "muted"
      mp.textContent = "当时心情：" + moodText
      hostBox.append(mp)
    }
    if (merged.our_words.length) {
      const wp = document.createElement("p")
      wp.textContent = "我们的话：" + merged.our_words.map((w) => `「${w.text}」`).join(" ")
      hostBox.append(wp)
    }
    if (merged.recollections.length) {
      const rp = document.createElement("p")
      rp.textContent = "回忆：" + merged.recollections.map((r) => {
        const who = r.author || r.authored_by ? `${r.author || r.authored_by}：` : ""
        return who + (r.text || "")
      }).filter(Boolean).join(" / ")
      hostBox.append(rp)
    }
    if (merged.keepMarks.length || merged.activeKeepers.size || merged.retention) {
      const kp = document.createElement("p")
      kp.className = "muted"
      const bits = []
      if (merged.activeKeepers.size) {
        bits.push("留存人：" + [...merged.activeKeepers].map((k) => AUTHOR_LABELS[k] || k).join("、"))
      }
      if (merged.keepMarks.length) {
        bits.push(
          merged.keepMarks
            .map((k) => {
              const who = k.owner || k.keeper || k.principal_id || k.authored_by
              const whoLabel = who ? (AUTHOR_LABELS[who] || who) + "：" : ""
              const isRevoked = Boolean(k.revoked_at) || k.active === false || k.revoked === true
              const detail = k.note || k.reason || k.kind || ""
              if (isRevoked) {
                const datePart = k.revoked_at ? `（${fmtLocalDay(k.revoked_at)}）` : ""
                return whoLabel + "已撤销" + (detail ? `·${detail}` : "") + datePart
              }
              const datePart = k.created_at ? `（${fmtLocalDay(k.created_at)}）` : ""
              return whoLabel + (detail || "留存") + datePart
            })
            .join("；"),
        )
      }
      if (merged.retention) {
        bits.push(typeof merged.retention === "string" ? merged.retention : JSON.stringify(merged.retention))
      }
      kp.textContent = "留存标记：" + bits.join(" · ")
      hostBox.append(kp)
    }
    if (merged.relations.length) {
      const relBox = document.createElement("div")
      relBox.className = "relations-list"
      const relHead = document.createElement("p")
      relHead.className = "muted"
      relHead.textContent = `关联（${merged.relations.length} 条）：`
      relBox.append(relHead)
      for (const r of merged.relations) {
        const item = document.createElement("p")
        item.textContent = formatRelationItem(r)
        relBox.append(item)
      }
      hostBox.append(relBox)
    }

    const readableSources = merged.source.filter((s) => !s.unavailable && s.status !== "unresolvable" && s.text)
    const isUnboundSentinel = (s) =>
      s && (s.reason === "EVENT_SOURCE_UNBOUND" || s.code === "EVENT_SOURCE_UNBOUND" || s.status === "unbound")
    const unreadableSources = merged.source.filter(
      (s) => (s.unavailable || s.status === "unresolvable") && !isUnboundSentinel(s),
    )
    const isUnbound =
      merged.eventSourceStatus === "unbound" ||
      (merged.sourceCount === 0 && readableSources.length === 0 && unreadableSources.length === 0)

    if (isUnbound) {
      const sp = document.createElement("p")
      sp.className = "warn"
      sp.textContent = "缺少原文"
      const btn = document.createElement("button")
      btn.textContent = "DS 一键匹配"
      btn.onclick = () => runRecalculate(mid, merged.job?.revision ?? fallbackRevision, btn)
      hostBox.append(sp, btn)
    } else if (readableSources.length || unreadableSources.length) {
      const srcBox = document.createElement("div")
      srcBox.className = "sources-list"
      const head = document.createElement("p")
      head.className = "muted"
      head.textContent = `已绑定原文（共 ${readableSources.length} 条可读${unreadableSources.length ? `，${unreadableSources.length} 条暂不可读` : ""}）：`
      srcBox.append(head)
      for (const s of readableSources) {
        const sp = document.createElement("p")
        sp.className = "source-entry"
        const who = s.sender ? `${s.sender}：` : ""
        sp.textContent = who + s.text
        srcBox.append(sp)
      }
      for (const u of unreadableSources) {
        const up = document.createElement("p")
        up.className = "warn"
        up.textContent = `原文段暂不可读：${u.reason || u.status || "UNAVAILABLE"}`
        srcBox.append(up)
      }
      hostBox.append(srcBox)
    } else if (merged.sectionStatus.source && merged.sectionStatus.source !== "complete" && merged.sectionStatus.source !== "empty") {
      const sp = document.createElement("p")
      sp.className = "warn"
      sp.textContent = `原文状态：${merged.sectionStatus.source}`
      hostBox.append(sp)
    }
  } catch (err) {
    hostBox.replaceChildren()
    const p = document.createElement("p")
    p.className = "warn"
    p.textContent = err.message
    hostBox.append(p)
  }
}

async function runRecalculate(mid, jobRevision, btn) {
  if (working.has(mid)) return
  const opened = date
  working.add(mid)
  btn.disabled = true
  btn.textContent = "匹配中…"
  let message
  try {
    const result = await request("memory/recalculate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memory_id: mid, revision: jobRevision ?? null }),
    })
    message = `${mid} · ${result.detail || result.status}`
  } catch (err) {
    message = `${mid} · ${err.message}`
  } finally {
    working.delete(mid)
  }
  if (date === opened) {
    await Promise.all([loadDay(), loadMonth()])
    if (date === opened) element("feedback").textContent = message
  }
}

function renderMemoryCard(row) {
  const card = document.createElement("article")
  card.className = "card"
  const copy = document.createElement("div")
  const mid = row.source_ref.id
  const title = document.createElement("strong")
  title.textContent = row.title === mid ? "记忆桶 " + mid : mid + " · " + row.title
  const failed = ["failed", "source_unavailable", "version_conflict", "credential_blocked"].includes(row.status)
  const missing = row.event_source_status === "unbound" || row.source_count === 0
  const details = document.createElement("p")
  details.textContent = missing ? "缺少原文" : "已绑定 " + row.source_count + " 段原文"
  if (missing || failed) details.className = "warn"
  copy.append(title, details)
  if ((missing || failed) && row.reason && (failed || row.status === "no_match")) {
    const reason = document.createElement("p")
    reason.className = "muted"
    reason.textContent = row.reason
    copy.append(reason)
  }

  const detailBox = document.createElement("div")
  detailBox.className = "detail-box"
  detailBox.hidden = true

  const actions = document.createElement("div")
  actions.className = "actions"
  const openBtn = document.createElement("button")
  openBtn.textContent = "查看完整桶"
  openBtn.onclick = () => {
    if (!detailBox.hidden) { detailBox.hidden = true; openBtn.textContent = "查看完整桶"; return }
    openBtn.textContent = "收起"
    void openMemoryDetail(mid, detailBox, row.revision)
  }
  actions.append(openBtn)

  if (missing || failed) {
    const matchBtn = document.createElement("button")
    matchBtn.textContent = working.has(mid) ? "匹配中…" : "DS 一键匹配"
    matchBtn.disabled = working.has(mid)
    matchBtn.onclick = () => runRecalculate(mid, row.revision, matchBtn)
    actions.append(matchBtn)
  }

  card.append(copy, actions, detailBox)
  return card
}

function renderPlanCard(row) {
  const card = document.createElement("article")
  card.className = "card"
  const pid = row.source_ref.id
  const copy = document.createElement("div")
  const tag = document.createElement("span")
  tag.className = "tag" + (row.overdue ? " warn" : "")
  tag.textContent = (PLAN_STATE_LABELS[row.state] || row.state) + (row.overdue ? " · 逾期" : "")
  const title = document.createElement("strong")
  title.textContent = row.title
  const meta = document.createElement("p")
  meta.className = "muted"
  const bits = []
  const rowDueParts = shanghaiDueParts(row)
  if (row.created_at) bits.push("写入：" + fmtLocalDay(row.created_at))
  if (row.deadline_date) {
    bits.push(
      "计划日期：" + rowDueParts.date + (!rowDueParts.allDay && rowDueParts.time ? " " + rowDueParts.time : ""),
    )
  }
  if (row.completed_at) bits.push("完成于：" + fmtLocalDay(row.completed_at) + (row.completion_timing ? "（" + (TIMING_LABELS[row.completion_timing] || row.completion_timing) + "）" : ""))
  if (row.abandoned_at) bits.push("取消于：" + fmtLocalDay(row.abandoned_at))
  meta.textContent = bits.join(" · ")
  copy.append(tag, title, meta)

  const detailBox = document.createElement("div")
  detailBox.className = "detail-box"
  detailBox.hidden = true

  const actions = document.createElement("div")
  actions.className = "actions"

  const openBtn = document.createElement("button")
  openBtn.textContent = "详情"
  openBtn.onclick = async () => {
    if (!detailBox.hidden) { detailBox.hidden = true; openBtn.textContent = "详情"; return }
    openBtn.textContent = "收起"
    detailBox.hidden = false
    detailBox.textContent = "正在读取计划详情…"
    try {
      const p = await request("plans/" + encodeURIComponent(pid))
      detailBox.replaceChildren()
      const body = document.createElement("div")
      body.className = "body-text"
      body.textContent = p.content || "（无正文）"
      detailBox.append(body)
      if (Array.isArray(p.links) && p.links.length) {
        const lp = document.createElement("p")
        lp.className = "muted"
        lp.textContent = "关联记忆：" + p.links.map((l) => `${l.memory_title || l.memory_id}${l.memory_date ? "（" + l.memory_date + "）" : ""}`).join("、")
        detailBox.append(lp)
      }

      // P0-1：保留原有 DDL 精度（全天日期 vs 精确上海时刻），未改值时不写版本
      const initial = shanghaiDueParts(p)
      const dueRow = document.createElement("div")
      dueRow.className = "row"
      const dueInput = document.createElement("input")
      dueInput.type = "date"
      dueInput.value = initial.date
      const timeInput = document.createElement("input")
      timeInput.type = "time"
      timeInput.value = initial.allDay ? "" : initial.time
      timeInput.hidden = initial.allDay
      const allDayLabel = document.createElement("label")
      const allDayBox = document.createElement("input")
      allDayBox.type = "checkbox"
      allDayBox.checked = initial.allDay
      allDayBox.onchange = () => {
        timeInput.hidden = allDayBox.checked
        if (!allDayBox.checked && !timeInput.value) {
          timeInput.value = initial.time || "23:59"
        }
      }
      allDayLabel.append(allDayBox, document.createTextNode("全天"))

      const saveBtn = document.createElement("button")
      saveBtn.textContent = "改计划日期"
      saveBtn.onclick = async () => {
        if (!dueInput.value) return
        const isAllDay = allDayBox.checked
        const timeVal = timeInput.value
        const unchanged =
          initial.initialDueAt !== null &&
          isAllDay === initial.allDay &&
          dueInput.value === initial.date &&
          (isAllDay || timeVal === initial.time)
        if (unchanged) {
          element("feedback").textContent = "计划日期与时刻未变化"
          return
        }
        if (!isAllDay && !timeVal) {
          element("feedback").textContent = "请填写截止时刻，或勾选“全天”"
          return
        }
        const sameTime = timeVal === initial.time
        const sec = sameTime ? initial.second : "00"
        const frac = sameTime ? (initial.frac || "") : ""
        const nextDueAt = isAllDay
          ? dueInput.value
          : `${dueInput.value}T${timeVal}:${sec}${frac}+08:00`
        saveBtn.disabled = true
        try {
          await request(`plans/${encodeURIComponent(pid)}/update`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ expected_version: p.version, due_at: nextDueAt }),
          })
          await Promise.all([loadDay(), loadMonth()])
          element("feedback").textContent = "已更新计划日期至 " + nextDueAt
        } catch (err) {
          element("feedback").textContent = err.message
          saveBtn.disabled = false
        }
      }
      dueRow.append(dueInput, timeInput, allDayLabel, saveBtn)
      detailBox.append(dueRow)
    } catch (err) {
      detailBox.textContent = err.message
    }
  }
  actions.append(openBtn)

  if (row.state !== "done") {
    const doneBtn = document.createElement("button")
    doneBtn.textContent = "完成"
    doneBtn.onclick = async () => {
      doneBtn.disabled = true
      try {
        await request(`plans/${encodeURIComponent(pid)}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expected_version: row.version }),
        })
        await Promise.all([loadDay(), loadMonth()])
      } catch (err) {
        element("feedback").textContent = err.message
        doneBtn.disabled = false
      }
    }
    actions.append(doneBtn)
  }
  if (row.state !== "cancelled") {
    const cancelBtn = document.createElement("button")
    cancelBtn.textContent = "取消"
    cancelBtn.onclick = async () => {
      cancelBtn.disabled = true
      try {
        await request(`plans/${encodeURIComponent(pid)}/cancel`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expected_version: row.version }),
        })
        await Promise.all([loadDay(), loadMonth()])
      } catch (err) {
        element("feedback").textContent = err.message
        cancelBtn.disabled = false
      }
    }
    actions.append(cancelBtn)
  }

  card.append(copy, actions, detailBox)
  return card
}

function starOccurrenceTags(row) {
  // P1-8：展示 S 保留的全部发生项（含混合来源时的待核实项标签）
  if (Array.isArray(row.occurrences) && row.occurrences.length) {
    return row.occurrences.map((occ) => {
      const base = occ.event === "star_written" ? "写下" : occ.event === "star_opened" ? "拆开" : occ.event
      return {
        label: occ.origin_status === "unverified" ? `${base}（来源待核实）` : base,
        unverified: occ.origin_status === "unverified",
      }
    })
  }
  const origins = row.event_origins && typeof row.event_origins === "object"
    ? Object.entries(row.event_origins)
    : []
  if (origins.length) {
    return origins.map(([ev, info]) => {
      const base = ev === "star_written" ? "写下" : ev === "star_opened" ? "拆开" : ev
      const unv = info?.origin_status === "unverified"
      return { label: unv ? `${base}（来源待核实）` : base, unverified: unv }
    })
  }
  return (row.matched_events || []).map((ev) => ({
    label: ev === "star_written" ? "写下" : ev === "star_opened" ? "拆开" : ev,
    unverified: false,
  }))
}

function renderStarCard(row) {
  const card = document.createElement("article")
  card.className = "card"
  const copy = document.createElement("div")
  for (const tagInfo of starOccurrenceTags(row)) {
    const t = document.createElement("span")
    t.className = "tag" + (tagInfo.unverified ? " muted" : "")
    t.textContent = tagInfo.label
    copy.append(t)
  }
  const title = document.createElement("strong")
  title.textContent = row.title
  const sub = document.createElement("p")
  sub.className = "muted"
  const parts = []
  if (row.author_name) parts.push("作者：" + row.author_name)
  if (row.opened_by_name) parts.push("拆开人：" + row.opened_by_name)
  if (row.visibility_kind === "mine_private") parts.push("我的私人瓶")
  sub.textContent = parts.join(" · ")
  copy.append(title, sub)

  const detailBox = document.createElement("div")
  detailBox.className = "detail-box"
  detailBox.hidden = true

  const actions = document.createElement("div")
  actions.className = "actions"
  const openBtn = document.createElement("button")
  openBtn.textContent = "打开星星"
  openBtn.onclick = async () => {
    if (!detailBox.hidden) { detailBox.hidden = true; openBtn.textContent = "打开星星"; return }
    openBtn.textContent = "收起"
    detailBox.hidden = false
    detailBox.textContent = "正在打开星星…"
    try {
      const kind = row.target?.kind === "star_mine" ? "mine" : "shared"
      const star = await request(`stars/${kind}/${encodeURIComponent(row.target.id)}`)
      detailBox.replaceChildren()
      const body = document.createElement("div")
      body.className = "body-text"
      body.textContent = star.content || ""
      detailBox.append(body)
      if (star.note) {
        const np = document.createElement("p")
        np.className = "muted"
        np.textContent = "注释：" + star.note
        detailBox.append(np)
      }
      if (Array.isArray(star.responses) && star.responses.length) {
        const rp = document.createElement("p")
        rp.textContent = "回应：" + star.responses.map((r) => `${r.responder_name || r.responder_id}：${r.text || "[语音]"}`).join(" / ")
        detailBox.append(rp)
      }
    } catch (err) {
      detailBox.textContent = err.message
    }
  }
  actions.append(openBtn)
  card.append(copy, actions, detailBox)
  return card
}

function renderGenericCard(row) {
  const card = document.createElement("article")
  card.className = "card"
  const copy = document.createElement("div")
  const title = document.createElement("strong")
  title.textContent = row.title || row.source_ref?.id || "条目"
  copy.append(title)
  if (row.detail) {
    const p = document.createElement("p")
    p.className = "muted"
    p.textContent = row.detail
    copy.append(p)
  }
  card.append(copy)
  return card
}

function renderDiaryCalendarCard(row) {
  const card = document.createElement("article")
  card.className = "card diary-card"
  const copy = document.createElement("div")
  const tag = document.createElement("span")
  tag.className = "tag"
  tag.textContent = AUTHOR_LABELS[row.author] || row.author || "日记"
  const title = document.createElement("strong")
  title.textContent = row.title || row.memory_id || "日记"
  copy.append(tag, title)
  if (row.pinned) {
    const p = document.createElement("span")
    p.className = "tag"
    p.textContent = "已 pin"
    copy.append(p)
  }
  const unreadTag = document.createElement("span")
  unreadTag.className = "tag special"
  unreadTag.textContent = "未读"
  unreadTag.hidden = !row.unread
  copy.append(unreadTag)
  if (row.mood) {
    const mp = document.createElement("p")
    mp.className = "muted"
    mp.textContent = "心情：" + row.mood
    copy.append(mp)
  }
  const detailBox = document.createElement("div")
  detailBox.className = "detail-box"
  detailBox.hidden = true
  const actions = document.createElement("div")
  actions.className = "actions"
  let busy = false
  const btn = document.createElement("button")
  btn.type = "button"
  btn.textContent = "阅读全文"
  btn.onclick = async () => {
    if (busy) return
    if (!detailBox.hidden) { detailBox.hidden = true; btn.textContent = "阅读全文"; return }
    busy = true; btn.disabled = true
    detailBox.hidden = false; btn.textContent = "收起"; detailBox.textContent = "正在读取…"
    try {
      const full = await request("diary/" + encodeURIComponent(row.memory_id || row.source_ref?.id || ""))
      unreadTag.hidden = true
      const nodes = []
      if (full.mood) {
        const mp = document.createElement("p")
        mp.className = "muted"
        mp.textContent = "心情：" + full.mood
        nodes.push(mp)
      }
      const bodyEl = document.createElement("div")
      bodyEl.className = "body-text"
      bodyEl.textContent = full.text || ""
      nodes.push(bodyEl)
      if (full.our_words?.length) {
        const h4 = document.createElement("h4")
        h4.textContent = "我们的话"
        nodes.push(h4)
        for (const w of full.our_words) {
          const wp = document.createElement("p")
          wp.className = "body-text"
          wp.textContent = `${AUTHOR_LABELS[w.speaker] || w.speaker}：${w.text}`
          nodes.push(wp)
        }
      }
      detailBox.replaceChildren(...nodes)
    } catch (err) {
      detailBox.textContent = err.message
    } finally {
      busy = false; btn.disabled = false
    }
  }
  actions.append(btn)
  card.append(copy, actions, detailBox)
  return card
}

function renderCardForSource(sourceKey, row) {
  if (sourceKey === "special_dates") return renderSpecialDateCard(row)
  if (sourceKey === "memory") return renderMemoryCard(row)
  if (sourceKey === "diary") return renderDiaryCalendarCard(row)
  if (sourceKey === "plans") return renderPlanCard(row)
  if (sourceKey === "stars") return renderStarCard(row)
  return renderGenericCard(row)
}

function renderHiddenStarPlaceholders(container, hw) {
  if (!hw || !hw.count) return
  const card = document.createElement("article")
  card.className = "card"
  const copy = document.createElement("div")
  const tag = document.createElement("span")
  tag.className = "tag"
  tag.textContent = hw.count > 1 ? `写下 × ${hw.count}` : "写下"
  const text = document.createElement("strong")
  text.textContent = hw.display_text || "这颗星星当前不可见哦"
  copy.append(tag, text)
  card.append(copy)
  container.append(card)
}

async function fetchSourceSafe(source, originGroup = "normal", cursor = null, targetDate = date) {
  try {
    const qs = new URLSearchParams({
      date: targetDate,
      source,
      limit: "50",
      origin_group: originGroup,
    })
    if (cursor) qs.set("cursor", cursor)
    const data = await request("day/items?" + qs)
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err.message }
  }
}

function attachLoadMoreButton(groupEl, sourceKey, originGroup, initialCursor, targetDate, epoch) {
  let nextCursor = initialCursor
  if (!nextCursor) return
  const btn = document.createElement("button")
  btn.className = "load-more"
  btn.textContent = "加载更多"
  btn.onclick = async () => {
    if (!nextCursor || btn.disabled) return
    btn.disabled = true
    btn.textContent = "加载中…"
    const res = await fetchSourceSafe(sourceKey, originGroup, nextCursor, targetDate)
    if (epoch !== dayLoad) return
    if (!res.ok) {
      btn.disabled = false
      btn.textContent = `加载失败（${res.error}），点击重试`
      return
    }
    for (const row of res.data.items || []) {
      groupEl.insertBefore(renderCardForSource(sourceKey, row), btn)
    }
    nextCursor = res.data.has_more && res.data.next_cursor ? res.data.next_cursor : null
    if (!nextCursor) {
      btn.remove()
    } else {
      btn.disabled = false
      btn.textContent = "加载更多"
    }
  }
  groupEl.append(btn)
}

async function loadDay() {
  const epoch = ++dayLoad
  const targetDate = date
  element("day").textContent = targetDate
  element("feedback").textContent = "正在读取…"
  element("sections").replaceChildren()

  // P1-7：优先读取后端注册表顺序，自动适配新增来源；先拉取 /day 概要同步最新注册顺序
  let sourcesToFetch = registeredSources
  try {
    const daySummary = await request("day?" + new URLSearchParams({ date: targetDate }))
    if (epoch !== dayLoad) return
    if (Array.isArray(daySummary.order) && daySummary.order.length) {
      sourcesToFetch = daySummary.order.map((key) => ({
        source_key: key,
        display_name: daySummary.sources?.[key]?.display_name || key,
      }))
      registeredSources = sourcesToFetch
    }
  } catch {
    /* 若概要失败仍按已知注册来源逐源读取并如实暴露单源错误 */
  }

  const results = await Promise.all(
    sourcesToFetch.map(async (src) => ({
      src,
      res: await fetchSourceSafe(src.source_key, "normal", null, targetDate),
    })),
  )
  if (epoch !== dayLoad) return

  const sections = element("sections")
  let unvTotal = 0
  const unvSources = []

  for (const { src, res } of results) {
    const key = src.source_key
    const label = src.display_name || key
    if (!res.ok) {
      const g = makeGroup(label)
      const p = document.createElement("p")
      p.className = "warn"
      p.textContent = res.error
      g.append(p)
      sections.append(g)
      continue
    }
    const items = res.data.items || []
    const hiddenCount = key === "stars" ? (res.data.hidden_written?.count ?? 0) : 0
    if (items.length || hiddenCount > 0) {
      const g = makeGroup(label)
      for (const row of items) g.append(renderCardForSource(key, row))
      if (key === "stars") renderHiddenStarPlaceholders(g, res.data.hidden_written)
      if (res.data.has_more && res.data.next_cursor) {
        attachLoadMoreButton(g, key, "normal", res.data.next_cursor, targetDate, epoch)
      }
      sections.append(g)
    }
    const uCnt = Number(res.data.unverified_count || 0)
    if (uCnt > 0) {
      unvTotal += uCnt
      unvSources.push(src)
    }
  }

  // §11.7 & P1-6：历史来源待核实可折叠区——支持续页与失败重试
  if (unvTotal > 0) {
    const det = document.createElement("details")
    det.className = "unverified"
    const sum = document.createElement("summary")
    sum.textContent = `历史来源待核实（${unvTotal} 项，展开查看）`
    const body = document.createElement("div")
    let loadedOk = false

    const loadUnverified = async () => {
      body.replaceChildren()
      const loading = document.createElement("p")
      loading.className = "muted"
      loading.textContent = "正在读取待核实项…"
      body.append(loading)
      const targets = unvSources.length ? unvSources : sourcesToFetch.filter((s) => s.source_key !== "special_dates")
      const unvResults = await Promise.all(
        targets.map(async (src) => ({
          src,
          res: await fetchSourceSafe(src.source_key, "unverified", null, targetDate),
        })),
      )
      if (epoch !== dayLoad) return
      body.replaceChildren()
      let anyFailed = false
      for (const { src, res } of unvResults) {
        const key = src.source_key
        if (!res.ok) {
          anyFailed = true
          const errRow = document.createElement("div")
          const p = document.createElement("p")
          p.className = "warn"
          p.textContent = `${src.display_name}待核实项读取失败：${res.error}`
          const retryBtn = document.createElement("button")
          retryBtn.textContent = "重试"
          retryBtn.onclick = () => void loadUnverified()
          errRow.append(p, retryBtn)
          body.append(errRow)
          continue
        }
        const items = res.data.items || []
        const hw = key === "stars" ? res.data.hidden_written : null
        if (!items.length && !(hw?.count > 0)) continue
        const subBox = makeGroup(`${src.display_name}（待核实）`)
        for (const r of items) subBox.append(renderCardForSource(key, r))
        if (key === "stars") renderHiddenStarPlaceholders(subBox, hw)
        if (res.data.has_more && res.data.next_cursor) {
          attachLoadMoreButton(subBox, key, "unverified", res.data.next_cursor, targetDate, epoch)
        }
        body.append(subBox)
      }
      loadedOk = !anyFailed
    }

    det.addEventListener("toggle", () => {
      if (det.open && !loadedOk) void loadUnverified()
    })
    det.append(sum, body)
    sections.append(det)
  }

  element("feedback").textContent = sections.children.length ? "" : "当天暂无记录。"
  lastRefreshAt = Date.now()
}


function setTab(which) {
  activeTab = which
  const isCal = which === "calendar"
  element("view-calendar").hidden = !isCal
  element("view-diary").hidden = isCal
  element("tab-calendar").setAttribute("aria-pressed", String(isCal))
  element("tab-diary").setAttribute("aria-pressed", String(!isCal))
  if (isCal && (!calendarStarted || calendarDirty)) {
    calendarStarted = true
    calendarDirty = false
    void loadMonth()
    void loadDay()
  }
  if (!isCal) void diaryNotebook.load()
}

function changeMonth(delta) {
  const d = new Date(month + "-01T12:00:00Z")
  d.setUTCMonth(d.getUTCMonth() + delta)
  month = d.toISOString().slice(0, 7)
  date = month === today.slice(0, 7) ? today : month + "-01"
  element("grid").replaceChildren()
  syncMonthLink()
  void loadMonth()
  void loadDay()
}

// P1-8：跨页切回（如从 S 拆星页 / M 计划页切回日历）自动刷新受影响月份与当天
function refreshOnReturn() {
  if (activeTab !== "calendar") return
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return
  if (Date.now() - lastRefreshAt < 1500) return
  lastRefreshAt = Date.now()
  void Promise.all([loadMonth(), loadDay()])
}

if (typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshOnReturn()
  })
}
if (typeof window !== "undefined" && window.addEventListener) {
  window.addEventListener("focus", () => refreshOnReturn())
}

element("prev").onclick = () => changeMonth(-1)
element("next").onclick = () => changeMonth(1)
element("refresh").onclick = () => Promise.all([loadMonth(), loadDay()])
element("tab-calendar").onclick = () => setTab("calendar")
element("tab-diary").onclick = () => setTab("diary")
diaryNotebook.bind()

setTab(pageParams.get("tab") === "diary" ? "diary" : "calendar")
