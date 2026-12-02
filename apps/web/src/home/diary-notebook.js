import { createCalendarDiaryOperations } from "./diary-operation.js"
import { collectDiaryRequests, diaryFieldPatch, diaryFormFields, rebaseDiaryFields, diaryWordsPatch, diaryWriteRejected, storedDiaryWords } from "../../../../packages/contracts/src/diary-operations.mjs"

export function createDiaryNotebook({ request, element, authorLabels, onMutated }) {
  let author = ""
  let cursor = null
  let pinnedOnly = false
  let unreadOnly = false
  let loadEpoch = 0
  let approvalEpoch = 0
  let loadingMore = false
  const operations = createCalendarDiaryOperations(request)
  const entryPath = id => "diary/" + encodeURIComponent(id)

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
  const entryIntent = (action, item, args, suffix = "", method = "POST") => ({
    action, args: item ? {...args,memory_id:item.memory_id} : args, body: JSON.stringify(args),
    method, path: item ? entryPath(item.memory_id) + suffix : "diary", target:item,
  })
  const deleteMessage = (status) => ({
    pending_approval:"删除申请已提交，等待char审批。", approved:"删除申请已批准，日记已删除。",
    rejected:"删除申请已拒绝。", withdrawn:"删除申请已撤回。", superseded:"删除申请已结束。",
    deleted:"日记已删除。",
  })[status]

  function editor(entry, onSaved, onCancel) {
    let slot = entry ? "edit:" + entry.memory_id : "create"
    const draft = operations.get(slot)?.draft
    const initial = draft ?? diaryFormFields(entry)
    const form = make("form", undefined, "diary-editor")
    const title = make("input")
    title.type = "text"; title.maxLength = 30; title.value = initial.title
    title.required = true; title.setAttribute("aria-label", "日记标题")
    const mood = make("input")
    mood.type = "text"; mood.maxLength = 200; mood.value = initial.mood
    mood.setAttribute("aria-label", "日记心情")
    const body = make("textarea")
    body.rows = 8; body.value = initial.text; body.required = true
    body.setAttribute("aria-label", "日记正文")
    const titleLabel = make("label", "标题")
    const moodLabel = make("label", "心情（可选，自由填写）")
    const bodyLabel = make("label", "正文")
    const notifyAgain = make("input")
    notifyAgain.type = "checkbox"
    const notifyLabel = make("label")
    notifyLabel.append(notifyAgain, " 保存后再提醒对方")
    titleLabel.append(title); moodLabel.append(mood); bodyLabel.append(body)
    const wordBox = make("div", undefined, "diary-words")
    const wordFields = []
    let record = entry
    let originalWords = entry ? storedDiaryWords(entry.our_words) : []
    let expectedVersion = entry?.version
    let busy = false
    let conflict = false
    let recovery = null
    let savedId = null
    const status = make("p", "", "warn")
    status.setAttribute("role", "status")
    const comparison = make("div", undefined, "diary-comparison")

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
    const currentFields = () => ({ title: title.value, text: body.value, mood: mood.value })
    function currentWords() {
      return wordFields.map(({ word_id, speaker, text }) => ({ word_id, speaker: speaker.value, text: text.value }))
    }
    for (const word of draft?.words ?? originalWords ?? []) addWord(word)
    const missingWords = make("p", "“我们的话”尚未完整载入。", "muted")
    const add = makeButton("添加一句话", () => { if (!busy && !recovery) addWord() })
    const savedDiaryDeleted = () => {
      recovery = "deleted"; conflict = false; savedId = null
      status.textContent = "这篇日记已经删除。可以复制当前草稿，然后关闭。"
    }
    const reload = makeButton("读取新版本，保留草稿", async () => {
      const target = savedId || record?.memory_id
      if (!target || busy || operations.get(slot)) return
      busy = true; syncControls()
      try {
        const latest = await request("diary/" + encodeURIComponent(target))
        const freshWords = storedDiaryWords(latest?.our_words)
        if (latest?.memory_id !== target || !Number.isInteger(latest.version)) throw new Error("日记读取结果不完整，请重试。")
        const wordChanges = diaryWordsPatch(originalWords, currentWords()).our_words
        const submittedWords = recovery === "stale" ? wordChanges : undefined
        if (!freshWords && (wordChanges || (!recovery && !conflict))) throw new Error("“我们的话”尚未完整载入，请重试读取。")
        if (recovery === "stale" || !wordChanges) {
          wordFields.length = 0
          wordBox.replaceChildren()
          for (const word of freshWords ?? []) addWord(word)
        }
        originalWords = freshWords
        const rebased = rebaseDiaryFields(record, currentFields(), latest)
        title.value = rebased.title; body.value = rebased.text; mood.value = rebased.mood
        record = latest
        slot = "edit:" + latest.memory_id
        expectedVersion = latest.version; conflict = false
        recovery = null; savedId = null
        const nodes = [make("h4", "对照最新版本：" + latest.original_title)]
        if (latest.mood) nodes.push(make("p", "心情：" + latest.mood, "muted"))
        nodes.push(make("p", latest.text, "body-text"))
        for (const word of freshWords ?? []) nodes.push(make("p", `${authorLabels[word.speaker] || word.speaker}：${word.text}`, "body-text"))
        if (submittedWords) {
          nodes.push(make("h4", `原请求中的话语（${submittedWords.length} 条）`))
          for (const word of submittedWords) nodes.push(make("p", `${authorLabels[word.speaker] || word.speaker}：${word.text}`, "body-text"))
        }
        comparison.replaceChildren(...nodes)
        status.textContent = "已读取现有日记。你的草稿仍保留，请对照后再保存；后续修改会写入这一篇日记。"
      } catch (error) {
        if (error.code === "DIARY_DELETED") savedDiaryDeleted()
        else status.textContent = errorText(error)
      } finally { busy = false; syncControls() }
    })
    reload.hidden = true
    const save = makeButton("保存日记", async () => {
      const prior = operations.get(slot)
      if (busy || prior?.status === "sending" || conflict || recovery) return
      if (!prior && (!title.value.trim() || !body.value.trim())) { status.textContent = "请填写标题和正文。"; return }
      const words = currentWords()
      const wordPatch = diaryWordsPatch(originalWords, words)
      if (!prior && wordPatch.our_words?.some(word => !word.text.trim())) { status.textContent = "请填写每句话，或移除空白行。"; return }
      const fields = currentFields()
      const changes = { ...diaryFieldPatch(record, fields), ...wordPatch,
        ...(record && notifyAgain.checked ? { notify_again: true } : {}) }
      if (record && !prior && !Object.keys(changes).length) { onSaved(record); return }
      const args = { ...(record ? { expected_version: expectedVersion } : {}), ...changes }
      busy = true; syncControls()
      status.textContent = "正在保存…"
      try {
        const saved = await operations.run(slot, {
          ...entryIntent(record ? "update" : "create", record, args, "", record ? "PATCH" : "POST"),
          draft:{...fields,words},
        })
        showSummary(saved.pin_summary)
        onMutated?.()
        onSaved(saved)
      } catch (error) {
        if ((error.code === "OPERATION_REPLAY_STALE" && error.detail?.deleted)
          || (record && error.code === "NOT_FOUND" && diaryWriteRejected(error, !!prior))) {
          savedDiaryDeleted()
        } else if (error.code === "OPERATION_REPLAY_STALE") {
          savedId = typeof error.detail?.memory_id === "string" ? error.detail.memory_id : record?.memory_id
          recovery = "stale"
          status.textContent = "这次保存已经完成，日记随后又有修改。请读取现有日记核对；你的草稿仍保留。"
        } else if (diaryWriteRejected(error, !!prior)) {
          status.textContent = ["BODY_TOO_LARGE", "payload_too_large"].includes(error.code)
            ? "日记内容超过请求大小上限，请缩短后再保存。" : errorText(error)
          conflict = error.code === "VERSION_CONFLICT"
        } else {
          status.textContent = "保存结果待确认。草稿仍可复制，也可以暂时退出后再确认。"
        }
      } finally {
        busy = false; syncControls(); syncDrafts()
      }
    })
    const cancel = makeButton("取消", () => {
      onCancel()
      if (recovery === "deleted") void load()
    })
    function syncControls() {
      const pending = operations.get(slot)
      const locked = busy || !!recovery || !!pending
      const deleted = recovery === "deleted"
      for (const input of [title, mood, body]) input.readOnly = locked
      notifyAgain.disabled = locked
      if (pending) notifyAgain.checked = pending.args?.notify_again === true
      const wordsLocked = locked || !originalWords
      add.disabled = wordsLocked
      missingWords.hidden = !!originalWords
      cancel.textContent = pending ? "暂时退出" : deleted ? "关闭草稿" : "取消"
      for (const word of wordFields) { word.speaker.disabled = wordsLocked; word.text.readOnly = wordsLocked; word.remove.disabled = wordsLocked }
      save.disabled = busy || pending?.status === "sending" || conflict || recovery === "stale" || deleted
      save.textContent = busy || pending?.status === "sending" ? "正在保存…" : pending ? "重试确认" : "保存日记"
      reload.disabled = busy || !!pending
      const needsWords = !originalWords && !recovery && !pending
      reload.hidden = !needsWords && !conflict && !(recovery === "stale" && savedId)
      const versionLabel = recovery === "stale" ? "读取已保存日记，保留草稿" : "读取新版本，保留草稿"
      reload.textContent = needsWords && !conflict ? "重新读取我们的话" : versionLabel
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
      make("p", entry ? `最初写于 ${entry.written_date || "日期待核实"}。` : "首次保存时按上海时间记录写入日期。", "muted"),
      titleLabel, moodLabel, bodyLabel, make("h4", "我们的话（可选，不需要绑定原文）"), wordBox, add,
      ...(entry ? [notifyLabel] : []), missingWords, status, reload, comparison, actions,
    )
    syncControls()
    return form
  }

  async function loadDeleteRequests() {
    const box = element("diary-delete-requests")
    if (!box) return
    const epoch = ++approvalEpoch
    const target = new URLSearchParams(location.search).get("approval")
    let items = [], unavailable = false
    try {
      items = await collectDiaryRequests(cursor => {
        const query = new URLSearchParams(target ? {request_id:target} : {status:"pending"})
        if (cursor) { query.set("cursor_created_at",cursor.created_at); query.set("cursor_id",cursor.request_id) }
        return request("diary/delete-requests?" + query)
      })
    } catch { unavailable = true }
    if (epoch !== approvalEpoch) return
    const approvals = new Map(items.map(item => [item.request_id, item]))
    for (const attempt of operations.entries()) {
      const id = attempt.args.request_id
      if (id && (!target || id === target) && !approvals.has(id)) approvals.set(id, attempt.target)
    }
    box.replaceChildren()
    if (!approvals.size) {
      if (unavailable || target) box.append(make("p", unavailable ? "删除申请暂时无法读取，请刷新重试。" : "未找到这份删除申请。"))
      return
    }
    const wrap = make("div", undefined, "diary-editor")
    wrap.append(make("h3", target ? "日记删除申请" : "待处理的日记删除申请"))
    for (const req of approvals.values()) {
      const slot = "request:" + req.request_id
      const card = make("div", undefined, "diary-word-row")
      const isApprover = req.approver_principal === "qiaosheng"
      card.append(make("strong", req.original_title || req.memory_id),
        make("p", (isApprover ? "char申请删除你的日记" : "你申请删除char的日记") + " · 理由：" + req.reason, "muted"))
      if (req.status && req.status !== "pending" && !operations.get(slot)) {
        const state = deleteMessage(req.status) ?? req.status
        card.append(make("p", state, "warn"))
        if (req.rejection_reason) card.append(make("p", "拒绝理由：" + req.rejection_reason))
        if (req.deleted && req.status !== "approved") card.append(make("p", "这篇日记已删除。"))
        wrap.append(card)
        continue
      }
      const status = make("p", "", "warn")
      status.setAttribute("role", "status")
      const acts = make("div", undefined, "actions")
      const reason = make("input")
      reason.type = "text"; reason.maxLength = 500
      reason.setAttribute("aria-label", "拒绝删除理由")
      const submit = async (decision) => {
        const pending = operations.get(slot)
        if (pending?.status === "sending") return
        const rejection = reason.value.trim()
        if (!pending && decision === "reject" && !rejection) {
          status.textContent = "拒绝删除申请必须填写理由。"; return
        }
        if (!pending && decision === "approve" && !window.confirm("确认彻底删除这篇日记？")) return
        const withdraw = decision === "withdraw"
        const body = withdraw ? {} : {decision,...(decision === "reject" ? {rejection_reason:rejection} : {})}
        const command = operations.run(slot, pending ?? {
          action: withdraw ? "delete.withdraw" : "delete.decide", method:"POST",
          path:"diary/delete-requests/" + encodeURIComponent(req.request_id) + (withdraw ? "/withdraw" : "/decide"),
          args: {...body, request_id:req.request_id}, body: JSON.stringify(body), target:req,
        })
        renderActions()
        try {
          const result = await command
          status.textContent = deleteMessage(result.status)
          if (result.deleted) { onMutated?.(); void load() }
          else void loadDeleteRequests()
        } catch (error) {
          status.textContent = errorText(error)
          if (!operations.get(slot) && ["DELETION_ALREADY_DECIDED","CONFLICT","NOT_FOUND","OPERATION_REPLAY_STALE"].includes(error.code)) void load()
        } finally {
          if (card.isConnected) renderActions()
          else void loadDeleteRequests()
        }
      }
      function renderActions() {
        const pending = operations.get(slot)
        acts.replaceChildren()
        if (pending) {
          const retry = makeButton(pending.status === "sending" ? "正在提交…" : "重试确认", () => submit())
          retry.disabled = pending.status === "sending"
          acts.append(retry)
        } else if (isApprover) {
          const approve = makeButton("同意删除", () => submit("approve"))
          approve.disabled = !["jiaming","qiaosheng"].includes(req.author)
          acts.append(approve, reason, makeButton("拒绝删除", () => submit("reject")))
        } else acts.append(makeButton("撤回申请", () => submit("withdraw")))
      }
      renderActions()
      card.append(acts,status); wrap.append(card)
    }
    box.append(wrap)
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
      `写于 ${item.written_date || "日期待核实"}${item.updated_at && item.updated_at !== item.created_at ? " · 已编辑" : ""}`,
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
    const pinSlot = "pin:" + item.memory_id
    const deleteSlot = "delete:" + item.memory_id
    const isOwnDiary = item.author === "qiaosheng"
    const knownAuthor = isOwnDiary || item.author === "jiaming"
    let pinNeedsRefresh = false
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
        const words = storedDiaryWords(full.our_words)
        if (words?.length) {
          nodes.push(make("h4", "我们的话"))
          for (const word of words) nodes.push(make("p", `${authorLabels[word.speaker] || word.speaker}：${word.text}`, "body-text"))
        }
        if (!words) nodes.push(make("p", "“我们的话”尚未完整载入。", "muted"))
        detailBox.replaceChildren(...nodes)
      } catch (error) { detailBox.textContent = errorText(error) }
      finally { busy = false; read.disabled = false; edit.disabled = editing }
    })
    const edit = makeButton("编辑日记", async () => {
      if (!isOwnDiary || busy || editing) return
      busy = true; edit.disabled = true; status.textContent = "正在读取当前版本…"
      try {
        const pending = operations.get("edit:" + item.memory_id)
        if (pending?.status === "sending") return
        const full = pending?.target ?? await request(entryPath(item.memory_id))
        if (!pending && item.unread) onMutated?.()
        if (!pending) { item.unread = false; unreadTag.hidden = true }
        editing = true; detailBox.hidden = false; read.hidden = true; pin.hidden = true; delBtn.hidden = true
        detailBox.replaceChildren(editor(full, () => { void load() }, () => {
          editing = false; detailBox.hidden = true; read.hidden = false; pin.hidden = false; delBtn.hidden = false; edit.disabled = false
          read.textContent = "阅读全文"
        }))
        status.textContent = ""
      } catch (error) { status.textContent = errorText(error) }
      finally { busy = false; edit.disabled = editing }
    })
    function showPin(result) {
      item.pinned = result.pinned; showSummary(result.pin_summary)
      pin.setAttribute("aria-pressed", String(item.pinned))
      pinTag.textContent = item.pinned ? "已 pin" : ""; pinTag.hidden = !item.pinned
    }
    async function refreshPin() {
      const latest = await request(entryPath(item.memory_id) + "?mark_read=false")
      if (latest?.memory_id !== item.memory_id || typeof latest.pinned !== "boolean")
        throw new Error("当前 pin 状态仍待核实。")
      pinNeedsRefresh = false
      showPin(latest)
      status.textContent = latest.pinned ? "当前已 pin。" : "当前未 pin。"
    }
    function syncPin() {
      const pending = operations.get(pinSlot)
      pin.disabled = busy || pending?.status === "sending"
      pin.textContent = pending ? "确认 pin 操作" : pinNeedsRefresh ? "核对当前 pin" : item.pinned ? "取消 pin" : "pin 到开窗包"
    }
    const pin = makeButton("", async () => {
      if (busy || operations.get(pinSlot)?.status === "sending") return
      busy = true; syncPin(); status.textContent = ""
      try {
        if (pinNeedsRefresh) { await refreshPin(); return }
        const result = await operations.run(pinSlot, entryIntent("pin", item, {pinned:!item.pinned}, "/pin"))
        showPin(result); onMutated?.()
        if (pinnedOnly && !item.pinned) void load()
      } catch (error) {
        status.textContent = errorText(error)
        if (error.code === "OPERATION_REPLAY_STALE") {
          pinNeedsRefresh = true
          try { await refreshPin() }
          catch (refreshError) {
            if (refreshError.code === "NOT_FOUND") { onMutated?.(); void load() }
            else status.textContent = errorText(refreshError)
          }
        }
      } finally {
        busy = false; syncPin()
        if (!card.isConnected) void load()
      }
    })
    pin.setAttribute("aria-pressed", String(!!item.pinned))
    syncPin()
    const delBtn = makeButton(!knownAuthor ? "作者待核实" : isOwnDiary ? "删除日记" : "申请删除", async () => {
      const pending = operations.get(deleteSlot)
      if (!knownAuthor || busy || editing || pending?.status === "sending") return
      if (isOwnDiary) {
        if (!pending && !window.confirm("确定彻底删除日记「" + item.original_title + "」吗？")) return
        busy = true; delBtn.disabled = true; status.textContent = "正在删除…"
        try {
          const result = await operations.run(deleteSlot, entryIntent("delete", item, {}, "/delete"))
          if (result.pin_summary) showSummary(result.pin_summary)
          onMutated?.(); void load()
        } catch (error) { status.textContent = errorText(error) }
        finally { busy = false; delBtn.disabled = false; syncDrafts() }
        return
      }
      detailBox.hidden = false
      const reasonInput = make("input")
      reasonInput.type = "text"; reasonInput.maxLength = 500
      reasonInput.setAttribute("aria-label", "删除申请理由")
      reasonInput.value = pending?.args.reason ?? ""
      const syncRequestControls = () => {
        const operation = operations.get(deleteSlot)
        reasonInput.readOnly = !!operation
        submitReq.textContent = operation ? "重试确认" : "提交删除申请"
        submitReq.disabled = busy || operation?.status === "sending"
      }
      const submitReq = makeButton("提交删除申请", async () => {
        const reason = (operations.get(deleteSlot)?.args.reason ?? reasonInput.value).trim()
        if (!reason) { status.textContent = "请填写删除申请理由。"; return }
        busy = true; syncRequestControls(); status.textContent = "正在提交删除申请…"
        try {
          const result = await operations.run(deleteSlot, entryIntent("delete", item, {reason}, "/delete"))
          detailBox.hidden = true
          status.textContent = deleteMessage(result.status)
          if (result.deleted) { onMutated?.(); void load() }
          void loadDeleteRequests()
        } catch (error) {
          status.textContent = errorText(error)
          if (error.code === "CONFLICT") void loadDeleteRequests()
        } finally { busy = false; syncRequestControls(); syncDrafts() }
      })
      const cancelReq = makeButton("关闭", () => { detailBox.hidden = true; detailBox.replaceChildren() })
      syncRequestControls()
      const reqActions = make("div", undefined, "actions")
      reqActions.append(submitReq, cancelReq)
      detailBox.replaceChildren(make("h4", "向char申请删除这篇日记"), reasonInput, reqActions)
    })
    delBtn.disabled = !knownAuthor
    actions.append(read)
    if (isOwnDiary) actions.append(edit)
    actions.append(pin, delBtn)
    card.append(copy, actions, status, detailBox)
    if (expanded) read.click()
    return card
  }

  async function load(nextAuthor = author, append = false) {
    if (append && loadingMore) return
    const epoch = append ? loadEpoch : ++loadEpoch
    if (!append) {
      author = nextAuthor; cursor = null; loadingMore = false
      for (const button of document.querySelectorAll("[data-diary-author]")) button.setAttribute("aria-pressed", String(button.dataset.diaryAuthor === author))
      element("diary-feedback").textContent = "正在读取日记…"
      element("diary-items").replaceChildren()
      void loadDeleteRequests()
      syncDrafts()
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
      let missingLinkedEntry = ""
      if (target && !items.some(item => item.memory_id === target)) {
        try {
          const detail = await request(entryPath(target) + "?mark_read=false")
          if (epoch !== loadEpoch) return
          items = [detail, ...items]
        } catch (error) {
          if (error.code === "DIARY_DELETED") missingLinkedEntry = "这篇日记已删除。"
          else if (error.code === "NOT_FOUND") missingLinkedEntry = "没有找到这篇日记。"
          else throw error
        }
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
      element("diary-feedback").textContent = missingLinkedEntry || (box.children.length ? "" : unreadOnly ? "暂无未读日记。" : "暂无日记。")
    } catch (error) {
      if (epoch !== loadEpoch || nextAuthor !== author) return
      const more = element("diary-items").querySelector("button.diary-load-more")
      if (append && more) { more.disabled = false; more.textContent = "加载失败，点击重试" }
      element("diary-feedback").textContent = errorText(error)
    } finally { if (epoch === loadEpoch) loadingMore = false }
  }

  function openDraft(entry) {
    const box = element("diary-editor")
    const close = () => {
      if (box.firstElementChild === form) box.replaceChildren()
      syncDrafts()
    }
    const form = editor(entry, () => { close(); void load() }, close)
    box.replaceChildren(form)
    syncDrafts()
  }

  function syncDrafts() {
    const create = element("diary-create")
    const pendingCreate = operations.get("create")
    const editorOpen = !!element("diary-editor")?.children.length
    if (create) {
      create.disabled = pendingCreate?.status === "sending" || editorOpen
      create.textContent = pendingCreate ? "恢复待确认日记" : "写今天的日记"
    }
    const recoveries = element("diary-pending")
    if (!recoveries) return
    recoveries.replaceChildren()
    if (editorOpen) return
    for (const attempt of operations.entries()) {
      const item = attempt.target
      if (attempt.action === "update" && item) {
        const resume = makeButton("恢复编辑「" + item.original_title + "」", () => openDraft(item))
        resume.disabled = attempt.status === "sending"
        recoveries.append(resume)
      } else if (attempt.action === "delete" && item) {
        const slot = "delete:" + item.memory_id
        const retry = makeButton("确认「" + item.original_title + "」的删除操作", async () => {
          retry.disabled = true
          try {
            const result = await operations.run(slot, attempt)
            await load()
            element("diary-feedback").textContent = deleteMessage(result.status)
            if (result.deleted) onMutated?.()
          } catch (error) { element("diary-feedback").textContent = errorText(error) }
          finally { syncDrafts() }
        })
        retry.disabled = attempt.status === "sending"
        recoveries.append(retry)
      }
    }
  }

  function bind() {
    for (const button of document.querySelectorAll("[data-diary-author]")) button.onclick = () => load(button.dataset.diaryAuthor, false)
    const create = element("diary-create")
    if (create) create.onclick = () => openDraft(null)
    const filter = element("diary-pinned")
    if (filter) filter.onclick = () => {
      pinnedOnly = !pinnedOnly; filter.setAttribute("aria-pressed", String(pinnedOnly)); return load()
    }
    const unreadBtn = element("diary-unread")
    if (unreadBtn) unreadBtn.onclick = () => {
      unreadOnly = !unreadOnly; unreadBtn.setAttribute("aria-pressed", String(unreadOnly)); return load()
    }
    const refresh = element("diary-refresh")
    if (refresh) refresh.onclick = () => load()
  }
  return { bind, load }
}
