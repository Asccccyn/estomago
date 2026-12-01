const UNKNOWN_CODES = new Set([
  "OUTCOME_UNKNOWN", "DIARY_OUTCOME_UNKNOWN", "IDEMPOTENCY_IN_PROGRESS",
  "MARIPOSA_UNREACHABLE", "INTERNAL", "SERVICE_UNAVAILABLE", "GATEWAY_TIMEOUT", "BAD_GATEWAY",
])

export function diaryWriteRejected(error, confirming) {
  if (error?.detail?.diary_operation_status === "not_committed") return true
  return !confirming && error?.status >= 400 && error.status < 500 && !UNKNOWN_CODES.has(error.code)
}

const isId = (value) => typeof value === "string" && value.length > 0

export function validDiaryReceipt(intent, result) {
  if (!isId(result?.memory_id) || (intent.targetFields.memory_id && result.memory_id !== intent.targetFields.memory_id)) return false
  const { action, args, targetFields } = intent
  if (action === "create" || action === "update") {
    return result.author === "qiaosheng" && typeof result.written_date === "string"
      && result.version === (action === "create" ? 1 : args.expected_version + 1)
      && typeof result.original_title === "string" && typeof result.text === "string"
  }
  if (action === "pin") {
    return result.pinned === args.pinned && !!result.pin_summary
      && ["total", "qiaosheng", "limit", "qiaosheng_limit"].every(field => Number.isInteger(result.pin_summary[field]))
  }
  if (action === "delete" && !args.reason) return result.status === "deleted" && result.deleted === true
  const request = result.request
  if (!isId(result.request_id) || request?.request_id !== result.request_id || request.memory_id !== result.memory_id
    || (targetFields.request_id && result.request_id !== targetFields.request_id)
    || (intent.target?.memory_id && result.memory_id !== intent.target.memory_id)
    || typeof result.deleted !== "boolean") return false
  const status = result.status === "pending_approval" ? "pending" : result.status
  if (request.status !== status) return false
  if (action === "delete") return ["pending", "approved", "rejected", "withdrawn", "superseded"].includes(status)
    && request.requester_principal === "qiaosheng" && request.approver_principal === "jiaming"
    && typeof request.reason === "string" && (status !== "pending" || !result.deleted)
  if (action === "delete.withdraw") return status === "withdrawn" && request.requester_principal === "qiaosheng"
  return status === (args.decision === "approve" ? "approved" : "rejected") && request.approver_principal === "qiaosheng"
    && (status !== "approved" || result.deleted)
}

const unknown = () => new Error("日记操作结果待确认，原请求和草稿已保留。")
const byteLength = (body) => new TextEncoder().encode(body).length

export function createDiaryOperations(request) {
  const attempts = new Map()
  return {
    get: slot => attempts.get(slot),
    entries: () => [...attempts.values()],
    async run(slot, intent) {
      const previous = attempts.get(slot)
      if (previous?.status === "sending") throw unknown()
      const attempt = previous ? { ...previous, status: "sending" } : {
        ...structuredClone(intent), key: "diary-ui-" + crypto.randomUUID(), status: "sending",
      }
      const payload = JSON.stringify(attempt.args)
      // Calendar reads up to 5 MiB. Its Mariposa call also includes the route
      // IDs and key in the 2 MiB capability envelope forwarded by the Host.
      const forwarded = JSON.stringify({ arguments: { ...attempt.args, ...attempt.targetFields }, idempotency_key: attempt.key })
      const tooLarge = byteLength(payload) > 5 * 1024 * 1024 || byteLength(forwarded) > 2 * 1024 * 1024
      if (!previous && tooLarge) {
        throw Object.assign(new Error("日记内容超过请求大小上限，请缩短后再保存。"), {code:"BODY_TOO_LARGE",status:413})
      }
      attempts.set(slot, attempt)
      const send = (path, method, body) => request(path, {
        method, headers: {"Content-Type":"application/json","Idempotency-Key":attempt.key}, body,
      })
      try {
        let result
        if (previous) {
          result = await send("diary/operation", "POST", JSON.stringify({action:attempt.action}))
          if (!validDiaryReceipt(attempt, result)) {
            if (tooLarge || attempt.receiptOnly || result?.diary_operation_status !== "unknown") throw unknown()
            result = await send(attempt.path, attempt.method, payload)
          }
        } else result = await send(attempt.path, attempt.method, payload)
        if (!validDiaryReceipt(attempt, result)) throw unknown()
        attempts.delete(slot)
        return result
      } catch (error) {
        if (error.code === "OPERATION_REPLAY_STALE" || diaryWriteRejected(error, !!previous)) attempts.delete(slot)
        else attempts.set(slot, {...attempt, status:"unknown", receiptOnly:attempt.receiptOnly || error.status === 413})
        throw error
      }
    },
  }
}
