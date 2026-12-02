import { createDiaryOperations } from "../../../../packages/contracts/src/diary-operations.mjs"

export function createCalendarDiaryOperations(request) {
  const bytes = text => new TextEncoder().encode(text).length
  function send(path, method, body, key) {
    return request(path, { method, body, headers: { "Content-Type": "application/json", "Idempotency-Key": key } })
  }
  return createDiaryOperations({
    actor: () => "qiaosheng",
    newKey: () => "diary-ui-" + crypto.randomUUID(),
    tooLarge(attempt) {
      const forwarded = JSON.stringify({ arguments: attempt.args, idempotency_key: attempt.key })
      return bytes(attempt.body) > 5 * 1024 * 1024 || bytes(forwarded) > 2 * 1024 * 1024
    },
    write: attempt => send(attempt.path, attempt.method, attempt.body, attempt.key),
    lookup: attempt => send("diary/operation", "POST", JSON.stringify({ action: attempt.action }), attempt.key),
  })
}
