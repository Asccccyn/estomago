import { validDiaryReceipt } from "../../../../packages/contracts/src/diary-receipts.mjs"

const UNKNOWN_CODES = new Set([
  "OUTCOME_UNKNOWN", "DIARY_OUTCOME_UNKNOWN", "IDEMPOTENCY_IN_PROGRESS",
  "MARIPOSA_UNREACHABLE", "INTERNAL", "SERVICE_UNAVAILABLE", "GATEWAY_TIMEOUT", "BAD_GATEWAY",
])

export function diaryWriteRejected(error, confirming) {
  if (error?.detail?.diary_operation_status === "not_committed") return true
  return !confirming && error?.status >= 400 && error.status < 500 && !UNKNOWN_CODES.has(error.code)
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
      const args = {...attempt.args, ...attempt.targetFields}
      const matches = value => validDiaryReceipt(attempt.action, args, "qiaosheng", value, attempt.target)
      const payload = JSON.stringify(attempt.args)
      // Calendar reads up to 5 MiB. Its Mariposa call also includes the route
      // IDs and key in the 2 MiB capability envelope forwarded by the Host.
      const forwarded = JSON.stringify({ arguments: args, idempotency_key: attempt.key })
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
          if (!matches(result)) {
            if (tooLarge || attempt.receiptOnly || result?.diary_operation_status !== "unknown") throw unknown()
            result = await send(attempt.path, attempt.method, payload)
          }
        } else result = await send(attempt.path, attempt.method, payload)
        if (!matches(result)) throw unknown()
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
