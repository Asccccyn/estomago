export function createDiaryNotebook({ request, element, fmtLocalDay, authorLabels, onMutated }) {
  let author = ""
  let cursor = null
  let pinnedOnly = false
  let unreadOnly = false
  let loadEpoch = 0
  let loadingMore = false
  let unconfirmedEditor = null
  const decisionAttempts = new Map()
  const deleteAttempts = new Map()
  const UNCERTAIN_ERROR_CODES = new Set([
    "OUTCOME_UNKNOWN",
    "DIARY_OUTCOME_UNKNOWN",
    "IDEMPOTENCY_IN_PROGRESS",
    "MARIPOSA_UNREACHABLE",
    "INTERNAL",
    "SERVICE_UNAVAILABLE",
    "GATEWAY_TIMEOUT",
    "BAD_GATEWAY",
  ])
  const isDefiniteRejection = (error, confirming) => {
    if (!error || typeof error !== "object") return false
    if (error.detail?.diary_operation_status === "not_committed") return true
    if (confirming) return false
    if (typeof error.status === "number" && (error.status < 400 || error.status >= 500)) return false
    const code = typeof error.code === "string" ? error.code : ""
    if (!code || UNCERTAIN_ERROR_CODES.has(code) || /^5\d\d$/.test(code)) return false
    return true
  }

  const make = (tag, text, className) => {
    const node = document.createElement(tag)
    if (text !== undefined) node.textContent = text
    if (className) node.className = className
    return node
  }
  const makeButton = (text, action) => {
    const button = make("button", text)
    button.type = "button"
    button.onclick = action
    return button
  }
  const errorText = (error) => /PIN.*LIMIT|LIMIT.*PIN/.test(error.code || "")
    ? "开窗日记名额已满。请先在「只看已 pin」中取消一条，再选择这篇日记。"
    : error.message
  const showSummary = (summary) => {
    const box = element("diary-pin-summary")
    if (!box) return
    box.textContent = summary
      ? `开窗日记 ${summary.total}/${summary.limit} 条，其中我的日记 ${summary.qiaosheng}/${summary.qiaosheng_limit} 条。`
      : "开窗日记最多 10 条，其中我的日记最多 5 条。"
  }
  const write = async (path, method, args, attempt) => {
    const payload = JSON.stringify(args)
    if (attempt.payload !== payload) {
      attempt.payload = payload
      attempt.key = "diary-ui-" + crypto.randomUUID()
      attempt.path = path; attempt.method = method
    }
    return request(path, {
      method,
      headers: { "Content-Type": "application/json", "Idempotency-Key": attempt.key },
      body: payload,
    })
  }
  const submitIdempotent = async (attemptsMap, mapKey, path, method, args) => {
    const attempt = attemptsMap.get(mapKey) || {}
    attemptsMap.set(mapKey, attempt)
    if (attempt.uncertain && JSON.stringify(args) !== attempt.payload) {
      throw new Error("请先用原决定和理由确认上次提交。")
    }
    try {
      const result = await write(path, method, args, attempt)
      attemptsMap.delete(mapKey)
      attempt.payload = null; attempt.uncertain = false
      return result
    } catch (error) {
      if (error.code === "DELETION_ALREADY_DECIDED" || error.code === "NOT_FOUND") {
        attemptsMap.delete(mapKey)
        attempt.payload = null; attempt.uncertain = false
        void load()
      } else if (isDefiniteRejection(error, Boolean(attempt.uncertain))) {
        attemptsMap.delete(mapKey)
        attempt.payload = null; attempt.uncertain = false
        if (error.code === "CONFLICT") void loadDeleteRequests()
      } else {
        attempt.uncertain = true
      }
      throw error
    }
  }

  function editor(entry, onSaved, onCancel) {
    const form = make("form", undefined, "diary-editor")
    const title = make("input")
    title.type = "text"; title.maxLength = 30; title.value = entry?.original_title || ""
    title.required = true; title.setAttribute("aria-label", "日记标题")
    const mood = make("input")
    mood.type = "text"; mood.maxLength = 200; mood.value = entry?.mood || ""
    mood.setAttribute("aria-label", "日记心情")
    const body = make("textarea")
    body.rows = 8; body.value = entry?.text || ""; body.required = true
    body.setAttribute("aria-label", "日记正文")
    const titleLabel = make("label", "标题")
    const moodLabel = make("label", "心情（可选，自由填写）")
    const bodyLabel = make("label", "正文")
    titleLabel.append(title); moodLabel.append(mood); bodyLabel.append(body)
    const wordBox = make("div", undefined, "diary-words")
    const wordFields = []
    let record = entry
    let expectedVersion = entry?.version
    let busy = false
    let conflict = false
    let recovery = null
    let savedId = null
    const attempt = {}
    const status = make("p", "", "warn")
    status.setAttribute("role", "status")
    const comparison = make("div", undefined, "diary-comparison")
    const setRecovery = (value) => {
      recovery = value
      if (value === "unknown" || value === "stale") unconfirmedEditor = form
      else if (unconfirmedEditor === form) unconfirmedEditor = null
    }

    const addWord = (word = { speaker: "qiaosheng", text: "" }) => {
      const row = make("div", undefined, "diary-word-row")
      const speaker = make("select")
      speaker.setAttribute("aria-label", "这句话的说话人")
      for (const [value, label] of [["qiaosheng", "我"], ["jiaming", "char"]]) {
        const option = make("option", label); option.value = value; speaker.append(option)
      }
      speaker.value = word.speaker
      const text = make("textarea")
      text.rows = 2; text.value = word.text; text.setAttribute("aria-label", "我们的话")
      const wordRecord = { word_id: word.word_id, speaker, text, row, remove: null }
      const remove = makeButton("移除这句话", () => {
        if (busy || recovery) return
        const index = wordFields.indexOf(wordRecord)
        if (index >= 0) wordFields.splice(index, 1)
        row.remove()
      })
      wordRecord.remove = remove
      row.append(speaker, text, remove); wordBox.append(row); wordFields.push(wordRecord)
    }
    for (const word of entry?.our_words || []) addWord(word)
    const add = makeButton("添加一句话", () => { if (!busy && !recovery) addWord() })
    const savedDiaryDeleted = () => {
      setRecovery("deleted"); conflict = false; savedId = null
      status.textContent = "这篇日记已经删除。可以复制当前草稿，然后关闭。"
    }
    const reload = makeButton("读取新版本，保留草稿", async () => {
      const target = savedId || record?.memory_id
      if (!target || busy || recovery === "unknown") return
      busy = true; syncControls()
      try {
        const latest = await request("diary/" + encodeURIComponent(target))
        if (latest.memory_id !== target || !Number.isInteger(latest.version)) throw new Error("日记读取结果不完整，请重试。")
        record = latest
        expectedVersion = latest.version; conflict = false
        setRecovery(null); savedId = null
        attempt.payload = null; attempt.key = null
        const nodes = [make("h4", "对照最新版本：" + latest.original_title)]
        if (latest.mood) nodes.push(make("p", "心情：" + latest.mood, "muted"))
        nodes.push(make("p", latest.text, "body-text"))
        for (const word of latest.our_words || []) nodes.push(make("p", `${authorLabels[word.speaker] || word.speaker}：${word.text}`, "body-text"))
        comparison.replaceChildren(...nodes)
        status.textContent = "已读取现有日记。你的草稿仍保留，请对照后再保存；后续修改会写入这一篇日记。"
      } catch (error) {
        if (error.code === "NOT_FOUND") savedDiaryDeleted()
        else status.textContent = errorText(error)
      } finally { busy = false; syncControls() }
    })
    reload.hidden = true
    const save = makeButton("保存日记", async () => {
      if (busy || conflict || recovery === "stale" || recovery === "deleted" || (unconfirmedEditor && unconfirmedEditor !== form)) return
      if (recovery !== "unknown" && (!title.value.trim() || !body.value.trim())) { status.textContent = "请填写标题和正文。"; return }
      if (recovery !== "unknown" && wordFields.some(word => !word.text.value.trim())) { status.textContent = "请填写每句话，或移除空白行。"; return }
      const trimmedMood = mood.value.trim()
      const origMood = (record?.mood || "").trim()
      const moodPatch = record
        ? (trimmedMood !== origMood ? { mood: trimmedMood || null } : {})
        : (trimmedMood ? { mood: trimmedMood } : {})
      const args = recovery === "unknown" ? JSON.parse(attempt.payload) : {
        ...(record ? { expected_version: expectedVersion } : {}),
        original_title: title.value.trim(), text: body.value.trim(),
        ...moodPatch,
        our_words: wordFields.map(word => ({
          ...(word.word_id ? { word_id: word.word_id } : {}),
          speaker: word.speaker.value, text: word.text.value.trim(),
        })),
      }
      busy = true; unconfirmedEditor = form; syncControls()
      status.textContent = "正在保存…"
      try {
        const path = recovery === "unknown" ? attempt.path : record ? "diary/" + encodeURIComponent(record.memory_id) : "diary"
        const method = recovery === "unknown" ? attempt.method : record ? "PATCH" : "POST"
        const saved = await write(path, method, args, attempt)
        if (!saved || typeof saved.memory_id !== "string" || !Number.isInteger(saved.version)) throw new Error("日记保存回应不完整。")
        setRecovery(null)
        showSummary(saved.pin_summary)
        onMutated?.()
        onSaved(saved)
      } catch (error) {
        if ((error.code === "OPERATION_REPLAY_STALE" && error.detail?.deleted) || (record && error.code === "NOT_FOUND")) {
          savedDiaryDeleted()
        } else if (error.code === "OPERATION_REPLAY_STALE") {
          savedId = typeof error.detail?.memory_id === "string" ? error.detail.memory_id : record?.memory_id
          setRecovery("stale")
          status.textContent = "这次保存已经完成，日记随后又有修改。请读取现有日记核对；你的草稿仍保留。"
        } else if (isDefiniteRejection(error, Boolean(recovery))) {
          setRecovery(null); attempt.payload = null; attempt.key = null
          status.textContent = ["BODY_TOO_LARGE", "payload_too_large"].includes(error.code)
            ? "日记内容超过请求大小上限，请缩短后再保存。" : errorText(error)
          conflict = error.code === "VERSION_CONFLICT"
        } else {
          setRecovery("unknown")
          status.textContent = error.code === "RATE_LIMITED"
            ? "确认请求受到限流，草稿已保留。请稍后点击「重试确认」。"
            : "暂时无法确认是否保存成功，内容已保留。请点击「重试确认」，确认这次保存后再编辑。"
        }
      } finally {
        busy = false; syncControls()
      }
    })
    const cancel = makeButton("取消", () => {
      if (busy || (recovery && recovery !== "deleted")) return
      onCancel()
      if (recovery === "deleted") void load()
    })
    function syncControls() {
      const locked = busy || !!recovery
      const deleted = recovery === "deleted"
      for (const input of [title, mood, body]) { input.disabled = locked && !deleted; input.readOnly = deleted }
      add.disabled = locked; cancel.disabled = locked && !deleted
      cancel.textContent = deleted ? "关闭草稿" : "取消"
      for (const word of wordFields) { word.speaker.disabled = locked; word.text.disabled = locked && !deleted; word.text.readOnly = deleted; word.remove.disabled = locked }
      save.disabled = busy || conflict || recovery === "stale" || deleted
      save.textContent = recovery === "unknown" ? "重试确认" : "保存日记"
      reload.disabled = busy
      reload.hidden = !conflict && !(recovery === "stale" && savedId)
      reload.textContent = recovery === "stale" ? "读取已保存日记，保留草稿" : "读取新版本，保留草稿"
    }
    // 输入语义（AGENTS §5）：Enter 不误提交（IME 合成期同样拦截），Cmd/Ctrl+Enter 或点击按钮提交
    const blockBareEnter = (event) => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) event.preventDefault()
    }
    title.addEventListener("keydown", blockBareEnter)
    mood.addEventListener("keydown", blockBareEnter)
    form.addEventListener("keydown", (event) => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        void save.onclick()
      }
    })
    form.addEventListener("submit", (event) => { event.preventDefault() })
    const actions = make("div", undefined, "actions")
    actions.append(save, cancel)
    form.append(
      make("h3", entry ? "编辑日记" : "写今天的日记"),
      make("p", entry ? `最初写于 ${entry.written_date || fmtLocalDay(entry.created_at)}，作者和写入日保留，修改直接覆盖不留旧版。` : "保存时记录今天的日期（上海时间）。可以回忆过去，不能补填写入日期。", "muted"),
      titleLabel, moodLabel, bodyLabel, make("h4", "我们的话（可选，不需要绑定原文）"), wordBox, add, status, reload, comparison, actions,
    )
    return form
  }

  async function loadDeleteRequests() {
    const box = element("diary-delete-requests")
    if (!box) return
    try {
      const res = await request("diary/delete-requests?status=pending")
      const items = res.items || []
      box.replaceChildren()
      if (!items.length) return
      const wrap = make("div", undefined, "diary-editor")
      wrap.append(make("h3", `待处理的日记删除申请（${items.length}）`))
      for (const req of items) {
        const card = make("div", undefined, "diary-word-row")
        const isApprover = req.approver_principal === "qiaosheng"
        const heading = `${req.original_title || req.memory_id}${req.written_date ? "（" + req.written_date + "）" : ""}`
        card.append(
          make("strong", heading),
          make("p", `${isApprover ? "char申请删除你的这篇日记" : "你申请删除char的这篇日记"} · 理由：${req.reason}`, "muted"),
        )
        const status = make("p", "", "warn")
        status.setAttribute("role", "status")
        const acts = make("div", undefined, "actions")
        const decide = (action, args) =>
          submitIdempotent(decisionAttempts, req.request_id,
            "diary/delete-requests/" + encodeURIComponent(req.request_id) + "/" + action, "POST", args)
        if (isApprover) {
          const rejectReason = make("input")
          rejectReason.type = "text"
          rejectReason.maxLength = 500
          rejectReason.setAttribute("aria-label", "拒绝删除理由")
          rejectReason.placeholder = "拒绝时请填写理由"
          const verifiedAuthor = ["jiaming", "qiaosheng"].includes(req.author)
          const approveBtn = makeButton("同意删除", async () => {
            approveBtn.disabled = true; rejectBtn.disabled = true
            try {
              await decide("decide", { decision: "approve" })
              onMutated?.()
              void load()
            } catch (err) {
              status.textContent = errorText(err)
              syncDecisionControls()
            }
          })
          const rejectBtn = makeButton("拒绝删除", async () => {
            const reason = rejectReason.value.trim()
            if (!reason) { status.textContent = "拒绝删除申请必须填写理由。"; return }
            approveBtn.disabled = true; rejectBtn.disabled = true
            try {
              await decide("decide", { decision: "reject", rejection_reason: reason })
              void load()
            } catch (err) {
              status.textContent = errorText(err)
              syncDecisionControls()
            }
          })
          function syncDecisionControls() {
            const active = decisionAttempts.get(req.request_id)
            const sent = active?.uncertain && active.payload ? JSON.parse(active.payload) : null
            approveBtn.disabled = !verifiedAuthor || sent?.decision === "reject"
            rejectBtn.disabled = sent?.decision === "approve"
            rejectReason.readOnly = Boolean(sent)
            if (sent?.decision === "reject") rejectReason.value = sent.rejection_reason
          }
          syncDecisionControls()
          acts.append(approveBtn, rejectReason, rejectBtn)
        } else {
          const withdrawBtn = makeButton("撤回申请", async () => {
            withdrawBtn.disabled = true
            try {
              await decide("withdraw", {})
              void load()
            } catch (err) {
              status.textContent = errorText(err)
              withdrawBtn.disabled = false
            }
          })
          acts.append(withdrawBtn)
        }
        card.append(acts, status)
        wrap.append(card)
      }
      box.append(wrap)
    } catch {
      /* 删除申请面板读取失败时不阻塞日记正文浏览 */
    }
  }

  let linkedEntry = new URLSearchParams(location.search).get("entry")

  function renderCard(item, expanded = false) {
    const card = make("article", undefined, "card diary-card")
    const copy = make("div")
    const tag = make("span", authorLabels[item.author] || item.author, "tag")
    const pinTag = make("span", item.pinned ? "已 pin" : "", "tag")
    pinTag.hidden = !item.pinned
    const unreadTag = make("span", item.unread ? "未读" : "", "tag special")
    unreadTag.hidden = !item.unread
    copy.append(tag, make("strong", item.original_title), pinTag, unreadTag)
    const metaText = [
      `写于 ${item.written_date || fmtLocalDay(item.created_at) || "日期待核实"}${item.updated_at && item.updated_at !== item.created_at ? " · 已编辑" : ""}`,
      item.mood ? `心情：${item.mood}` : "",
    ].filter(Boolean).join(" · ")
    copy.append(make("p", metaText, "muted"), make("p", item.excerpt || ""))
    const detailBox = make("div", undefined, "detail-box")
    detailBox.hidden = true
    const status = make("p", "", "warn")
    status.setAttribute("role", "status")
    const actions = make("div", undefined, "actions")
    let editing = false
    let busy = false
    const pinAttempt = {}
    const read = makeButton("阅读全文", async () => {
      if (busy) return
      if (!detailBox.hidden) { detailBox.hidden = true; read.textContent = "阅读全文"; return }
      busy = true; read.disabled = true; edit.disabled = true
      detailBox.hidden = false; read.textContent = "收起"; detailBox.textContent = "正在读取…"
      try {
        const full = await request("diary/" + encodeURIComponent(item.memory_id))
        if (item.unread) onMutated?.()
        item.unread = false
        unreadTag.hidden = true
        const nodes = []
        if (full.mood) nodes.push(make("p", "心情：" + full.mood, "muted"))
        nodes.push(make("div", full.text || "", "body-text"))
        if (full.our_words?.length) {
          nodes.push(make("h4", "我们的话"))
          for (const word of full.our_words) nodes.push(make("p", `${authorLabels[word.speaker] || word.speaker}：${word.text}`, "body-text"))
        }
        detailBox.replaceChildren(...nodes)
      } catch (error) { detailBox.textContent = errorText(error) }
      finally { busy = false; read.disabled = false; edit.disabled = editing }
    })
    const edit = makeButton("编辑日记", async () => {
      if (busy || editing || unconfirmedEditor) return
      busy = true; edit.disabled = true; status.textContent = "正在读取当前版本…"
      try {
        const full = await request("diary/" + encodeURIComponent(item.memory_id))
        if (item.unread) onMutated?.()
        item.unread = false; unreadTag.hidden = true
        editing = true; detailBox.hidden = false; read.hidden = true; pin.hidden = true; delBtn.hidden = true
        detailBox.replaceChildren(editor(full, () => { void load() }, () => {
          editing = false; detailBox.hidden = true; read.hidden = false; pin.hidden = false; delBtn.hidden = false; edit.disabled = false
          read.textContent = "阅读全文"
        }))
        status.textContent = ""
      } catch (error) { status.textContent = errorText(error) }
      finally { busy = false; edit.disabled = editing }
    })
    const pin = makeButton(item.pinned ? "取消 pin" : "pin 到开窗包", async () => {
      if (busy || unconfirmedEditor) return
      busy = true; pin.disabled = true; status.textContent = ""
      try {
        const result = await write("diary/" + encodeURIComponent(item.memory_id) + "/pin", "POST", { pinned: !item.pinned }, pinAttempt)
        item.pinned = result.pinned; showSummary(result.pin_summary)
        onMutated?.()
        pin.textContent = item.pinned ? "取消 pin" : "pin 到开窗包"
        pin.setAttribute("aria-pressed", String(item.pinned))
        pinTag.textContent = item.pinned ? "已 pin" : ""; pinTag.hidden = !item.pinned
        if (pinnedOnly && !item.pinned) void load()
      } catch (error) { status.textContent = errorText(error) }
      finally { busy = false; pin.disabled = false }
    })
    pin.setAttribute("aria-pressed", String(!!item.pinned))
    const isOwnDiary = item.author === "qiaosheng"
    const knownAuthor = isOwnDiary || item.author === "jiaming"
    const delBtn = makeButton(!knownAuthor ? "作者待核实" : isOwnDiary ? "删除日记" : "申请删除", async () => {
      if (!knownAuthor || busy || editing || unconfirmedEditor) return
      if (isOwnDiary) {
        const pendingSelf = deleteAttempts.get(item.memory_id)
        if (!pendingSelf?.uncertain && typeof window !== "undefined" && typeof window.confirm === "function"
          && !window.confirm(`确定彻底删除日记「${item.original_title}」吗？删除后无法恢复。`)) return
        busy = true; delBtn.disabled = true; status.textContent = "正在删除…"
        try {
          const result = await submitIdempotent(deleteAttempts, item.memory_id,
            "diary/" + encodeURIComponent(item.memory_id) + "/delete", "POST", {})
          if (result.pin_summary) showSummary(result.pin_summary)
          onMutated?.()
          void load()
        } catch (error) { status.textContent = errorText(error) }
        finally { busy = false; delBtn.disabled = false }
        return
      }
      // 删对方写的日记：展开填写理由，经对方审批
      detailBox.hidden = false
      const reasonInput = make("input")
      reasonInput.type = "text"; reasonInput.maxLength = 500
      reasonInput.setAttribute("aria-label", "删除申请理由")
      reasonInput.placeholder = "请说明为什么想删除char的这篇日记（需对方审批）"
      const syncRequestControls = () => {
        const active = deleteAttempts.get(item.memory_id)
        const sent = active?.uncertain && active.payload ? JSON.parse(active.payload) : null
        reasonInput.readOnly = Boolean(sent)
        if (sent?.reason) reasonInput.value = sent.reason
        submitReq.textContent = sent ? "重试确认" : "提交删除申请"
        cancelReq.disabled = busy || Boolean(sent)
      }
      const submitReq = makeButton("提交删除申请", async () => {
        const active = deleteAttempts.get(item.memory_id)
        const sent = active?.uncertain && active.payload ? JSON.parse(active.payload) : null
        const reason = sent ? sent.reason : reasonInput.value.trim()
        if (!reason) { status.textContent = "请填写删除申请理由。"; return }
        busy = true; submitReq.disabled = true; cancelReq.disabled = true; status.textContent = "正在提交删除申请…"
        try {
          const result = await submitIdempotent(deleteAttempts, item.memory_id,
            "diary/" + encodeURIComponent(item.memory_id) + "/delete", "POST", { reason })
          detailBox.hidden = true
          status.textContent = result.status === "pending_approval" ? "删除申请已提交，等待char审批。" : "删除申请已处理。"
          if (result.deleted) { onMutated?.(); void load() }
          void loadDeleteRequests()
        } catch (error) { status.textContent = errorText(error) }
        finally { busy = false; submitReq.disabled = false; syncRequestControls() }
      })
      const cancelReq = makeButton("取消", () => {
        if (deleteAttempts.get(item.memory_id)?.uncertain) return
        detailBox.hidden = true; detailBox.replaceChildren()
      })
      syncRequestControls()
      const reqActions = make("div", undefined, "actions")
      reqActions.append(submitReq, cancelReq)
      detailBox.replaceChildren(make("h4", "向char申请删除这篇日记"), reasonInput, reqActions)
    })
    delBtn.disabled = !knownAuthor
    actions.append(read, edit, pin, delBtn)
    card.append(copy, actions, status, detailBox)
    if (expanded) read.click()
    return card
  }

  async function load(nextAuthor = author, append = false) {
    if (unconfirmedEditor) {
      element("diary-feedback").textContent = "请先确认待保存日记的结果，草稿已保留在当前页面。"
      return
    }
    if (append && loadingMore) return
    const epoch = append ? loadEpoch : ++loadEpoch
    if (!append) {
      author = nextAuthor; cursor = null; loadingMore = false
      for (const button of document.querySelectorAll("[data-diary-author]")) button.setAttribute("aria-pressed", String(button.dataset.diaryAuthor === author))
      element("diary-feedback").textContent = "正在读取日记…"
      element("diary-items").replaceChildren()
      void loadDeleteRequests()
    } else loadingMore = true
    try {
      const params = new URLSearchParams({ limit: "50" })
      if (nextAuthor) params.set("author", nextAuthor)
      if (pinnedOnly) params.set("pinned", "true")
      if (unreadOnly) params.set("unread_only", "true")
      if (append && cursor) {
        if (cursor.created_at) params.set("cursor_created_at", cursor.created_at)
        if (cursor.memory_date) params.set("cursor_date", cursor.memory_date)
        if (cursor.memory_id) params.set("cursor_id", cursor.memory_id)
      }
      const result = await request("diary?" + params)
      if (epoch !== loadEpoch || nextAuthor !== author) return
      const box = element("diary-items")
      box.querySelector("button.diary-load-more")?.remove()
      let items = result.items || []
      const target = !append && linkedEntry
      if (target && !items.some(item => item.memory_id === target)) {
        const detail = await request("diary/" + encodeURIComponent(target) + "?mark_read=false")
        if (epoch !== loadEpoch) return
        items = [detail, ...items]
      }
      if (target) {
        linkedEntry = null
        items = [...items.filter(item => item.memory_id === target), ...items.filter(item => item.memory_id !== target)]
      }
      for (const item of items) box.append(renderCard(item, item.memory_id === target))
      cursor = result.next_cursor || null; showSummary(result.pin_summary)
      if (cursor) {
        const more = makeButton("加载更多日记", () => {
          more.disabled = true; more.textContent = "加载中…"
          return load(author, true)
        })
        more.className = "diary-load-more load-more"; box.append(more)
      }
      element("diary-feedback").textContent = box.children.length ? "" : (unreadOnly ? "暂无未读日记。" : "暂无日记。")
    } catch (error) {
      if (epoch !== loadEpoch || nextAuthor !== author) return
      const more = element("diary-items").querySelector("button.diary-load-more")
      if (append && more) { more.disabled = false; more.textContent = "加载失败，点击重试" }
      element("diary-feedback").textContent = errorText(error)
    } finally { if (epoch === loadEpoch) loadingMore = false }
  }

  function bind() {
    for (const button of document.querySelectorAll("[data-diary-author]")) button.onclick = () => load(button.dataset.diaryAuthor, false)
    const create = element("diary-create")
    if (create) create.onclick = () => {
      if (unconfirmedEditor) return
      create.disabled = true
      const box = element("diary-editor")
      const close = () => { box.replaceChildren(); create.disabled = false }
      box.replaceChildren(editor(null, () => { close(); void load() }, close))
    }
    const filter = element("diary-pinned")
    if (filter) filter.onclick = () => {
      if (unconfirmedEditor) return
      pinnedOnly = !pinnedOnly; filter.setAttribute("aria-pressed", String(pinnedOnly)); return load()
    }
    const unreadBtn = element("diary-unread")
    if (unreadBtn) unreadBtn.onclick = () => {
      if (unconfirmedEditor) return
      unreadOnly = !unreadOnly; unreadBtn.setAttribute("aria-pressed", String(unreadOnly)); return load()
    }
    const refresh = element("diary-refresh")
    if (refresh) refresh.onclick = () => load()
  }
  return { bind, load }
}
