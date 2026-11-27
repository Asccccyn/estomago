const element = (id) => document.getElementById(id)
const today = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
}).format(new Date())
let date = today
let month = date.slice(0, 7)
let dayLoad = 0
let monthLoad = 0
let currentDiaryAuthor = ""
const working = new Set()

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

if (new URLSearchParams(location.search).get("season") === "summer")
  element("back").href = "/home/index.html?season=summer"

function fmtLocalDay(iso) {
  if (!iso) return ""
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date(iso))
  } catch {
    return String(iso).slice(0, 10)
  }
}

async function request(url, options) {
  const res = await fetch("/api/v1/calendar/" + url, options)
  if (res.status === 401) {
    location.assign("/login")
    throw new Error("请重新登录。")
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok)
    throw new Error(
      data.error?.message ?? "日历请求失败（HTTP " + res.status + "）",
    )
  return data
}

function drawDays(days) {
  const grid = element("grid")
  grid.replaceChildren()
  for (const [i, day] of days.entries()) {
    const button = document.createElement("button")
    if (i === 0)
      button.style.gridColumnStart = String(
        ((new Date(day.date + "T12:00:00Z").getUTCDay() + 6) % 7) + 1,
      )
    const num = document.createElement("span")
    num.textContent = String(Number(day.date.slice(-2)))
    button.append(num)
    button.dataset.date = day.date
    button.setAttribute("aria-pressed", String(date === day.date))

    const labels = []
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
    if (day.counts?.stars) parts.push(day.counts.stars + "星")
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

async function loadMonth() {
  const epoch = ++monthLoad
  element("month").textContent = month.replace("-", " 年 ") + " 月"
  element("month-error").textContent = ""
  element("plan-gaps").textContent = ""
  try {
    const res = await request("month?" + new URLSearchParams({ month }))
    if (epoch !== monthLoad) return
    drawDays(res.days)
    const problems = Object.entries(res.source_status || {})
      .filter(([, st]) => st !== "ready")
      .map(([k, st]) => `${k}：${res.source_errors?.[k] ?? st}`)
    if (problems.length) {
      element("month-error").textContent = "部分来源暂不可用或未配置：" + problems.join("；")
    }
    if (res.plan_gaps) {
      const gp = []
      if (res.plan_gaps.missing_due_count > 0) gp.push(`${res.plan_gaps.missing_due_count} 项历史计划待补日期`)
      if (res.plan_gaps.unlinked_plan_buckets_count > 0) gp.push(`${res.plan_gaps.unlinked_plan_buckets_count} 只计划桶待补关联`)
      element("plan-gaps").textContent = gp.join(" · ")
    }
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

function renderSpecialDates(container, res) {
  if (!res.ok) {
    const g = makeGroup("纪念日与特殊日期")
    const p = document.createElement("p")
    p.className = "warn"
    p.textContent = res.error
    g.append(p)
    container.append(g)
    return
  }
  if (!res.data.items.length) return
  const g = makeGroup("纪念日与特殊日期")
  for (const row of res.data.items) {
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
    g.append(card)
  }
  container.append(g)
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
      memory: cur.sections?.memory || {},
      categories: cur.sections?.categories || [],
      mood: cur.sections?.mood || {},
      our_words: [...(cur.sections?.our_words || [])],
      recollections: [...(cur.sections?.recollections || [])],
      relations: [...(cur.sections?.relations || [])],
      source: [...(cur.sections?.source || [])],
      textParts: [cur.sections?.memory?.text || ""],
    }
    while (!cur.complete && cur.next_cursor) {
      cur = await request(
        "memory/" + encodeURIComponent(mid) + "?" + new URLSearchParams({ cursor: cur.next_cursor }),
      )
      if (cur.sections?.memory?.text) merged.textParts.push(cur.sections.memory.text)
      if (Array.isArray(cur.sections?.our_words)) merged.our_words.push(...cur.sections.our_words)
      if (Array.isArray(cur.sections?.recollections)) merged.recollections.push(...cur.sections.recollections)
      if (Array.isArray(cur.sections?.relations)) merged.relations.push(...cur.sections.relations)
      if (Array.isArray(cur.sections?.source)) merged.source.push(...cur.sections.source)
    }

    hostBox.replaceChildren()
    const meta = document.createElement("p")
    meta.className = "muted"
    const cats = merged.categories.join(" / ") || "无分类"
    const moodTags = (merged.mood?.tags || []).join("、")
    meta.textContent = `发生日：${merged.memory.memory_date || "未定"} · 分类：${cats}${moodTags ? " · 心情：" + moodTags : ""}`
    hostBox.append(meta)

    const body = document.createElement("div")
    body.className = "body-text"
    body.textContent = merged.textParts.join("") || "（无正文）"
    hostBox.append(body)

    if (merged.mood?.text) {
      const mp = document.createElement("p")
      mp.className = "muted"
      mp.textContent = "当时心情：" + merged.mood.text
      hostBox.append(mp)
    }
    if (merged.our_words.length) {
      const wp = document.createElement("p")
      wp.textContent = "我们的话：" + merged.our_words.map((w) => `「${w.text}」`).join(" ")
      hostBox.append(wp)
    }
    if (merged.recollections.length) {
      const rp = document.createElement("p")
      rp.textContent = "回忆：" + merged.recollections.map((r) => r.text).filter(Boolean).join(" / ")
      hostBox.append(rp)
    }
    const planLinks = merged.relations.filter((r) => r.domain === "plan_link" && r.other?.plan_id)
    if (planLinks.length) {
      const pp = document.createElement("p")
      pp.textContent = "关联计划：" + planLinks.map((r) =>
        `${r.other.title || r.other.plan_id}（${PLAN_STATE_LABELS[r.other.state] || r.other.state || ""}${r.other.deadline_date ? " · " + r.other.deadline_date : ""}）`,
      ).join("；")
      hostBox.append(pp)
    }
    const realSources = merged.source.filter((s) => !s.unavailable && s.text)
    if (realSources.length) {
      const sp = document.createElement("p")
      sp.className = "muted"
      sp.textContent = `已绑定原文（${realSources.length} 条消息）：` + realSources.slice(0, 4).map((s) => s.text.slice(0, 60)).join(" / ")
      hostBox.append(sp)
    } else if (cur.source_count === 0) {
      const sp = document.createElement("p")
      sp.className = "warn"
      sp.textContent = "缺少原文"
      const btn = document.createElement("button")
      btn.textContent = "DS 一键匹配"
      btn.onclick = () => runRecalculate(mid, cur.source_binding_job?.revision ?? fallbackRevision, btn)
      hostBox.append(sp, btn)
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
  const missing = row.source_count === 0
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
  if (row.created_at) bits.push("写入：" + fmtLocalDay(row.created_at))
  if (row.deadline_date) bits.push("计划日期：" + row.deadline_date + (row.due_precision === "datetime" ? "（含时刻）" : ""))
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
      const dueRow = document.createElement("div")
      dueRow.className = "row"
      const dueInput = document.createElement("input")
      dueInput.type = "date"
      dueInput.value = p.deadline_date || date
      const saveBtn = document.createElement("button")
      saveBtn.textContent = "改计划日期"
      saveBtn.onclick = async () => {
        if (!dueInput.value) return
        saveBtn.disabled = true
        try {
          await request(`plans/${encodeURIComponent(pid)}/update`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ expected_version: p.version, due_at: dueInput.value }),
          })
          await Promise.all([loadDay(), loadMonth()])
          element("feedback").textContent = "已更新计划日期至 " + dueInput.value
        } catch (err) {
          element("feedback").textContent = err.message
          saveBtn.disabled = false
        }
      }
      dueRow.append(dueInput, saveBtn)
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

function renderStarCard(row) {
  const card = document.createElement("article")
  card.className = "card"
  const copy = document.createElement("div")
  const evLabels = (row.matched_events || []).map((e) => e === "star_written" ? "写下" : e === "star_opened" ? "拆开" : e)
  for (const label of evLabels) {
    const t = document.createElement("span")
    t.className = "tag"
    t.textContent = label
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

async function fetchSourceSafe(source, originGroup = "normal") {
  try {
    const data = await request(
      "day/items?" + new URLSearchParams({ date, source, limit: "50", origin_group: originGroup }),
    )
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err.message }
  }
}

async function loadDay() {
  const epoch = ++dayLoad
  element("day").textContent = date
  element("feedback").textContent = "正在读取…"
  element("sections").replaceChildren()

  // §13.1 固定顺序：纪念日/特殊日期 → 记忆 → DDL 计划 → 写下或拆开的星
  const [spRes, memRes, planRes, starRes] = await Promise.all([
    fetchSourceSafe("special_dates"),
    fetchSourceSafe("memory"),
    fetchSourceSafe("plans"),
    fetchSourceSafe("stars"),
  ])
  if (epoch !== dayLoad) return

  const sections = element("sections")
  renderSpecialDates(sections, spRes)

  if (!memRes.ok) {
    const g = makeGroup("记忆")
    const p = document.createElement("p"); p.className = "warn"; p.textContent = memRes.error
    g.append(p); sections.append(g)
  } else if (memRes.data.items.length) {
    const g = makeGroup("记忆")
    for (const row of memRes.data.items) g.append(renderMemoryCard(row))
    sections.append(g)
  }

  if (!planRes.ok) {
    const g = makeGroup("计划")
    const p = document.createElement("p"); p.className = "warn"; p.textContent = planRes.error
    g.append(p); sections.append(g)
  } else if (planRes.data.items.length) {
    const g = makeGroup("计划")
    for (const row of planRes.data.items) g.append(renderPlanCard(row))
    sections.append(g)
  }

  if (!starRes.ok) {
    const g = makeGroup("许愿星")
    const p = document.createElement("p"); p.className = "warn"; p.textContent = starRes.error
    g.append(p); sections.append(g)
  } else if (starRes.data.items.length || (starRes.data.hidden_written?.count ?? 0) > 0) {
    const g = makeGroup("许愿星")
    for (const row of starRes.data.items) g.append(renderStarCard(row))
    renderHiddenStarPlaceholders(g, starRes.data.hidden_written)
    sections.append(g)
  }

  // §11.7 历史来源待核实可折叠区（不默认铺满汇总页，保留可读入口）
  const unvTotal =
    (memRes.ok ? memRes.data.unverified_count || 0 : 0) +
    (planRes.ok ? planRes.data.unverified_count || 0 : 0) +
    (starRes.ok ? starRes.data.unverified_count || 0 : 0)
  if (unvTotal > 0) {
    const det = document.createElement("details")
    det.className = "unverified"
    const sum = document.createElement("summary")
    sum.textContent = `历史来源待核实（${unvTotal} 项，展开查看）`
    const body = document.createElement("div")
    let loaded = false
    det.addEventListener("toggle", async () => {
      if (!det.open || loaded) return
      loaded = true
      body.textContent = "正在读取待核实项…"
      const [um, up, us] = await Promise.all([
        fetchSourceSafe("memory", "unverified"),
        fetchSourceSafe("plans", "unverified"),
        fetchSourceSafe("stars", "unverified"),
      ])
      body.replaceChildren()
      if (um.ok) for (const r of um.data.items) body.append(renderMemoryCard(r))
      if (up.ok) for (const r of up.data.items) body.append(renderPlanCard(r))
      if (us.ok) {
        for (const r of us.data.items) body.append(renderStarCard(r))
        renderHiddenStarPlaceholders(body, us.data.hidden_written)
      }
    })
    det.append(sum, body)
    sections.append(det)
  }

  element("feedback").textContent = sections.children.length ? "" : "当天暂无记录。"
}

async function loadDiary(author = currentDiaryAuthor) {
  currentDiaryAuthor = author
  for (const btn of document.querySelectorAll("[data-diary-author]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.diaryAuthor === author))
  }
  element("diary-feedback").textContent = "正在读取日记…"
  element("diary-items").replaceChildren()
  try {
    const qs = new URLSearchParams({ limit: "50" })
    if (author) qs.set("author", author)
    const res = await request("diary?" + qs)
    const box = element("diary-items")
    for (const item of res.items || []) {
      const card = document.createElement("article")
      card.className = "card"
      const copy = document.createElement("div")
      const tag = document.createElement("span")
      tag.className = "tag"
      tag.textContent = AUTHOR_LABELS[item.author] || item.author
      const title = document.createElement("strong")
      title.textContent = item.original_title
      const meta = document.createElement("p")
      meta.className = "muted"
      meta.textContent = `日期：${item.memory_date || fmtLocalDay(item.created_at) || "未定"} · 创建于 ${fmtLocalDay(item.created_at)}`
      const excerpt = document.createElement("p")
      excerpt.textContent = item.excerpt || ""
      copy.append(tag, title, meta, excerpt)

      const detailBox = document.createElement("div")
      detailBox.className = "detail-box"
      detailBox.hidden = true

      const btn = document.createElement("button")
      btn.textContent = "阅读全文"
      btn.onclick = async () => {
        if (!detailBox.hidden) { detailBox.hidden = true; btn.textContent = "阅读全文"; return }
        btn.textContent = "收起"
        detailBox.hidden = false
        detailBox.textContent = "正在读取…"
        try {
          const full = await request("diary/" + encodeURIComponent(item.memory_id))
          detailBox.replaceChildren()
          const body = document.createElement("div")
          body.className = "body-text"
          body.textContent = full.text || ""
          detailBox.append(body)
        } catch (err) {
          detailBox.textContent = err.message
        }
      }
      card.append(copy, btn, detailBox)
      box.append(card)
    }
    element("diary-feedback").textContent = (res.items || []).length ? "" : "暂无日记。"
  } catch (err) {
    element("diary-feedback").textContent = err.message
  }
}

function setTab(which) {
  const isCal = which === "calendar"
  element("view-calendar").hidden = !isCal
  element("view-diary").hidden = isCal
  element("tab-calendar").setAttribute("aria-pressed", String(isCal))
  element("tab-diary").setAttribute("aria-pressed", String(!isCal))
  if (!isCal) void loadDiary(currentDiaryAuthor)
}

function changeMonth(delta) {
  const d = new Date(month + "-01T12:00:00Z")
  d.setUTCMonth(d.getUTCMonth() + delta)
  month = d.toISOString().slice(0, 7)
  date = month === today.slice(0, 7) ? today : month + "-01"
  element("grid").replaceChildren()
  void loadMonth()
  void loadDay()
}

element("prev").onclick = () => changeMonth(-1)
element("next").onclick = () => changeMonth(1)
element("refresh").onclick = () => Promise.all([loadMonth(), loadDay()])
element("tab-calendar").onclick = () => setTab("calendar")
element("tab-diary").onclick = () => setTab("diary")
for (const btn of document.querySelectorAll("[data-diary-author]")) {
  btn.onclick = () => void loadDiary(btn.dataset.diaryAuthor)
}

void loadMonth()
void loadDay()
