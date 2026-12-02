# 双作者日记与开窗携带

Mariposa 保存日记正本。2026-12-01 15:30 PST 起，生产使用 Mariposa v52、estómago 聊天库 v100 和同一份 132 项能力合同。est 提供网页、模型工具、窗口去重、提醒和日历映射。

## 内容与身份

- 宿主用户和char都可以写新日记、编辑自己所写的日记、选择或取消任一方日记的 pin。
- 创建时由 Mariposa 确定作者和真实写入时间。`written_date` 由 `created_at` 按上海时区派生；正文可以回忆过去，写入日期不能回填。编辑原位覆写（不保留旧版本行），保留原作者和创建时间，并记录实际编辑人。
- 日记支持可选心情文字 `mood`（≤200 字符，历史心情只保留文字字段，清除旧标签；编辑传空串清空、缺席保留）和可选 `our_words`（每条含说话人与文字，独立于聊天原文；编辑省略保留原组，提供数组则更新整组，已有条目可带 `word_id`）。
- 已读/未读双向对称按阅读者记录：写完和修改对操作者本人算已读，对另一方初始未读；修改不重置对方的已读态。用户网页经 `memory.diary.owner.{list,get}` 以 `qiaosheng` 身份阅读，模型经 `memory.diary.{list,get}` 以 `jiaming` 身份阅读，互不串用。
- 编辑必须提交 `expected_version`，冲突返回当前版本，不覆盖并发修改。
- 删除适用对称生命周期：作者删除自己写的日记直接物理删除（同事务清理 `diary_pins`/`diary_reads`/`diary_moods`/子表）；删除对方写的日记须填 `reason` 发起申请，由原作者 `approve` 物理删除或 `reject`（必填 `rejection_reason`），发起方可 `withdraw` 撤回待审批申请。取消 pin 只取消携带、不删除日记。
- pin 是两人共享的集合：总计最多 10 条，其中宿主用户写的最多 5 条，char写的没有额外个人限额。达到上限后，先明确取消已有选择，再选新的一篇，不自动替换。开窗携带每篇的完整数据（标题、写入日、心情、正文、我们的话）。

## 接口与模型入口

模型在需要发现日记工具时，通过 `tool_define` 取得参数定义，再使用 `tool_invoke` 传入工具名、`definition_id` 和 `arguments`。若当前模型请求已经直接提供该日记工具，则可按该请求的工具定义调用。

日记首次创建和作者明确选择的再提醒分别以正本写入事实为准，五分钟后进入现有投递机会。普通修订沿用原提醒。对同一收件人，尚未投递和打开的同篇提醒合并到最新一次动作。已送达的记录保留，删除也保留提醒的发生时间。

模型续请求携带抽到的日记前，Host 用本次提供方请求 ID 向 Mariposa 取得该修订的派发许可。正本编辑与删除在同一事务内检查该许可。仍有在途许可时返回 `DIARY_DISPATCH_PENDING`，原操作键可重试。Host 的持久 outbox 会在对应驱动结束后释放，并在宿主恢复时按原请求身份补确认。

| estómago 入口 | Mariposa 能力 | 约束 |
| --- | --- | --- |
| `GET /api/v1/calendar/diary` | `memory.diary.owner.list` | 支持 `author`、`pinned`、`unread_only` 与游标分页，返回 `pin_summary` 及宿主用户侧已读态 |
| `GET /api/v1/calendar/diary/:id` | `memory.diary.owner.get` | 读取完整正文、自由心情、原话、版本；默认标已读（支持 `mark_read=false`） |
| `POST /api/v1/calendar/diary` | `memory.diary.owner.create` | 已鉴权 owner 路由，作者固定为宿主用户，支持 `mood` / `our_words` |
| `PATCH /api/v1/calendar/diary/:id` | `memory.diary.owner.update` | 仅宿主用户本人作品可编辑，保留原 ID、作者与创建日 |
| `POST /api/v1/calendar/diary/:id/pin` | `memory.diary.owner.pin` | 已鉴权 owner 路由，body 为 `{pinned: boolean}` |
| `DELETE /api/v1/calendar/diary/:id`（兼容 `POST /:id/delete`） | `memory.diary.owner.delete` | 删自己直删；删对方须带 `{reason}` 发起审批 |
| `POST /api/v1/calendar/diary/operation` | 原写能力的 HTTP 回执查证 | 请求携带原动作和 Idempotency-Key |
| `GET /api/v1/calendar/diary/delete-requests` | `memory.diary.owner.delete.list` | 支持 `status` / `memory_id` / `role`（`all`/`approver`/`requester`） |
| `POST /api/v1/calendar/diary/delete-requests/:requestId/decide` | `memory.diary.owner.delete.decide` | 审批对方申请：`{decision: 'approve'\|'reject', rejection_reason?}` |
| `POST /api/v1/calendar/diary/delete-requests/:requestId/withdraw` | `memory.diary.owner.delete.withdraw` | 撤回自己发起的 `pending` 申请 |
| `GET /api/v1/calendar/month` / `/day`（`diary` 来源） | `memory.diary.calendar` | 按上海 `written_date` 聚合（含心跳写入）；日历月视图挂紧凑小图标（日记 `.cal-icon-diary`、许愿星 `.cal-icon-star`） |
| `diary_read` | `memory.diary.list/get` | 两步最小读：`list` 默认只返新未读标题与写入日（`author=jiaming`/`pinned=true` 给目录，可传 `include_read=true` 翻历史）；`get` 仅返正文/心情/我们的话并标已读 |
| `diary_write` | `memory.diary.create/update` | `action=create/update`；新日记作者为char；接入 `PROSE_FIELDS` 字面汉字守卫（含 `our_words[].text`） |
| `diary_pin` | `memory.diary.pin` | 选择或取消下一窗携带 |
| `diary_delete` | `memory.diary.delete*` | `action=delete/requests/decide/withdraw`；`reason`/`rejection_reason` 接入字面汉字守卫 |

网页写入带 `Idempotency-Key`，模型写入带 `idempotency_key`。页面在发送前保存原动作、请求、键与必要草稿，并用实际请求信封的 UTF-8 字节数预检。未知结果可用原键的小请求查询。未知态中的 413 仍保留原请求和可复制草稿。回执缺失维持待确认，业务拒绝以该键的事务证明结束。目标后续变化时先读取现态。

同一审批申请共用一条在途记录。审批和撤回沿用原决定、理由与操作键。申请回执包含目标日记、申请身份和当前状态。列表分页携带 `created_at` 与 `memory_id`。

Mari v50 从历史创建时间统一写入日，清理日记的来源残留与旧心情标签。既有正文、心情文字、话语、原始聊天和普通记忆绑定均保留。作者待核实的日记仍可阅读。

网页 payload 和模型 schema 都不接受作者、写入日期或 actor。owner 专属能力及 `memory.diary.calendar` 只在 Mariposa 明确授权的 `estomago_builtin` 宿主 HTTP 绑定中可用，既不向 MCP 暴露，也不接受 MCP 调用。v96 发布基线的基础目录有 62 项，其中 D 组 45 项，四个日记工具都在 D 组。

在待发布的双向新动态基线 `7406716c` 中，`diary_write` 默认常驻（C 组），`diary_read`、`diary_pin`、`diary_delete` 默认按需（D 组）。Host 冷启动同步活动的 `direct` 窗口时，将符合当前常驻配置的写日记工具提升为常驻，并去掉原按需激活项中的重复名称。已关闭窗口与 `legacy`、`deferred` 协议窗口保留原目录。窗口已携带的日记仍按开窗快照冻结。`diary_write`（`original_title`/`text`/`mood`/`our_words[].text`）与 `diary_delete`（`reason`/`rejection_reason`）受 `PROSE_FIELDS` 字面汉字守卫保护，拦截 `\uXXXX` 避免写成形近字。

业务输入 schema 来自 `integrations/mariposa/contracts/capabilities.v1.json`。模型阅读回包坚持最小 JSON 投影：
- `diary_read(action=list)` 仅返回 `items[{memory_id, original_title, written_date, author}]`、`has_more`、`next_cursor?`（不带 `excerpt`、`pin_summary` 等冗余字段）。
- `diary_read(action=get)` 仅返回 `memory_id`、`version`、`text`、`mood?`、`our_words?`（不再重复返回标题/日期等列表已见字段，不裁切正文）。
- 网页前端编辑器遵循 AGENTS §5 输入法规则：检测 `isComposing` 并在单行标题/心情框拦截裸回车，使用 `Cmd/Ctrl+Enter` 提交。

## 创建提醒

现有 partner-activity 以 Mariposa 首次创建事实汇集另一位接收者的提醒。编辑沿用原提醒。网页打开单条提醒或模型通过 `partner_activity_list(receipt=...)` 打开后完成该条；相关日记正文和删除申请操作由各自入口处理。提示实际送达只更新投递进度，每次仅记录已展示条目。v99 保留可核实的旧回执，历史静默与实际送达分别记录。

## 开窗、心跳与日历边界

- **召回与普通心跳排除**：所有日记都退出普通召回和近三日 `memory_days`。每日普通 `memory` 心跳从 `memory.list` 抽取记忆时继续排除 `categories` 含 `diary` 的条目。
- **独立日记心跳源**：库迁移 **v96** 与心跳合约新增独立 `diary` 心跳源（`mariposa:diary:<id>`），与 `memory` 心跳彻底隔离：从全部日记池抽卡，卡面预算上限 **64 KiB**；抽卡绑定阶段 `markRead: false`（未实际展开不消耗未读），仅在提供方确认收到卡片后对char标读。交付凭据与标读待办在 est 同一事务落盘，Mari 暂时不可用时跨重启补记；心跳时间线区分自删、申请、批准、拒绝和撤回，查询 `requests` 只读。抽卡遍历至末页，候选和实际结果共用 64 KiB 上限，同时遵守本轮剩余结果预算。
- **当前窗口资格**　同一天复用固定卡组，展示号码、领取及发送前均按活动模型窗口核对稳定日记 ID。证据来自实际送达的正文工具结果、开窗正文、已交付心跳卡和当前有效轨迹中的成功写操作。新窗独立比较。主动阅读保持可用。
- **来源冷静期**　以卡面实际送达的 `delivered_at` 维持 30 天和既有在途保护。日常聊天复用同一交付合同。预留话原卡一次交付后永久出池，首次真实回复的既有例外继续生效。
- **日历同步**：`calendar-routes.ts` 将 `diary` 从 `EXCLUDED_CALENDAR_SOURCES` 移除并在 `DEFAULT_CALENDAR_REGISTRY` 注册 `diaryAdapter`（`['special_dates', 'memory', 'diary', 'plans', 'stars']`），按上海 `written_date` 呈现日记并包含心跳期间写入的日记。月视图在日期数字旁以紧凑小图标标注许愿星与日记。
- **开窗 pin 携带**：只有 pin 集合通过 Mariposa `bootstrap.get(profile=estomago)` 的 `diaries` 段进入开窗，每篇携带完整标题、写入日、自由心情 `mood`、正文与 `our_words`。该段包含 `items/count/total/next_cursor` 与两个名额上限；首包没有足够字节时可返回空 items 和 `diaries_offset=0`，宿主继续取页。
  - 日记列表续页用 `bootstrap.next(section=diaries)`；正文、原话和超长历史心情沿既有 `section=memory_item` 协议续取。
  - 原话的 `item_offset` 数原话条目，`char_offset` 数该条内的 Unicode 码点。宿主展平同一说话人组中的多个 texts，按游标拼回单条长句，不把组数误当条数，也不把续段显示成另一句话。
  - 续页必须属于同一快照和资源。pin、自由心情、正文或原话变化导致快照失效时，整包重建；超时、分页上限或局部缺段如实披露，不把不完整正文缓存为完整。日记不会计入普通召回的已送达覆盖范围。
  - 成功开出的窗口冻结其开窗资料，之后改 pin 在下一窗生效。准备或提交失败尚未形成真实窗口；重试前清理该会话的 pending 缓存，重新读取当前 pin 集合，不能沿用失败前的选择。

实现落点为 `modules/memory/diary.ts`、`capabilities/model-arguments.ts`、`server/routes/diary.ts`、`server/calendar-routes.ts`、`modules/heartbeat/{sources,actions}.ts`、`integrations/mariposa/{client,bootstrap-pages}.ts`、`runtime/window-bootstrap.ts` 和 `runtime/supervisor.ts`。网页模块由 `server/home-assets.ts` 注册日记本和操作确认模块，日历展示位于 `apps/web/src/home/{calendar.html,calendar.js}`。

双向提醒通过已有日记列表的 `references_only=true` 模式取回对方首次创建的日记引用。提示送达后，收件人仍可选择何时打开正文。[双向新动态与共读划线裁定](../../README.md#双向新动态与共读划线裁定)

## 验证入口

- `tests/integration/calendar-cross-repo.test.ts`：隔离真实 Mariposa HTTP 服务验证双方写入与自由心情、双向对称未读与 `owner` 读隔离、编辑保留作者与原位覆写、双方互 pin 携带心情、对称删除（自删直删 / 删对方申请-审批-撤回）、日历按上海日期聚合（含心跳写入）、真实静态模块路由，以及长正文和长原话完整进入开窗。
- `tests/unit/tool-literal-han.test.ts`：验证 `diary_write`（含 `our_words[].text`）与 `diary_delete` 的 `\uXXXX` 字面汉字拦截。
- `tests/integration/heartbeat-source-adapters.test.ts` 与 `tests/unit/heartbeat-diary-exclusion.test.ts`：验证普通 `memory` 心跳排除日记，同时独立 `diary` 心跳源可从全部日记抽卡（64 KiB 上限，选卡和复核保留未读）。
- `tests/unit/exec-v1-wp6-calendar.test.ts` 与 `tests/unit/calendar-audit-remediation.test.ts`：验证日历注册 `diary` 来源、网页编辑器自由心情/未读/对称删除/幂等重试/冲突保留草稿及 IME 输入安全。
- `tests/unit/bootstrap-pages.test.ts`、`tests/unit/carry-assembly.test.ts`、`tests/unit/tool-resident-catalog-policy.test.ts` 与工具目录 golden：验证同说话人分组、条内游标、分页缺口、快照失效、日记不参与召回覆盖及 4 项日记工具的可发现性。冷启动目录规则由 `tests/unit/window-toolset-sync.test.ts` 验证。


## 日记写回执、提醒确认和实际交付

Mari 发布各日记写动作的输出字段与业务校验。同步工具同时校验能力 JSON、回执定义和校验模块。两个网页与模型按原动作、操作者、目标和决定验收，残缺回包保留原键。网页重试状态机同样从 Mari 同步，浏览器各自仅负责 HTTP 信封与展示。日历、四季主页和 iOS 均沿用既有入口。

网页打开单条提醒先取得详情与该条的凭据，详情在可见面板显示后才确认。确认暂时不可用时，同一浏览器标签在查看正文后返回聊天也会重试同一凭据。保存的是已展示详情的回执和会话范围。服务端按当前身份再次核对。模型单条打开沿已确认提供方请求中对应的工具结果确认。目录、提示投递、正文已读和心跳交付各记自己的事实。v99 兼容 v96 的首次启用与 v97 的旧回执，启用前的历史静默，原来的新建待办保留原 receipt。v97 已确认请求中实际展示过的创建项可恢复旧完成状态。旧修订覆盖了首次回执、又缺少可核实的交付证据时，保留原条目待看并静默自动创建提示。

同一日记的资格由真实窗口与交付账本裁定。API 驱动在续请求组装时替换重复卡，原生 SDK 在 MCP 回包交出前复核已经封口的助手工具批次。同批主动读尚未完成或已失败时，本次抽卡结为 not_dispatched，号码继续可用。模型在下一批重选原号才会送出卡面。API 与原生 SDK 使用相同的批次裁定。异篇可以同时交付。最终发送前仍检查窗口身份、来源版本与实际正文。

旧 v96 活动窗的 pin 兼容只检查仍在有效轨迹及提供方协议中的指定旧开窗格式。Host 用不标读的 Mari 详情核对正文与版本，按系统块哈希在现有 manifest 补记来源。旧版正文已被改写或来源暂不可核实时，只暂缓该块内有对应身份线索的自动抽卡，不登记已见或冷静期。新窗重新计算。

两个最终网页可在隔离环境运行 `tests/cross-project/diary-browser.mjs`。原生 SDK 的同篇与异篇对照仍在 `tests/integration/calendar-cross-repo.test.ts`。

审批采集沿 Mari 游标读取各页，提醒与网页都可按原 `request_id` 取得申请现态。终态深链显示决定、理由和正本状态。明确待审批的目标才提供决定按钮。已签发的提醒由所属来源解析，临时不可用时保留原凭据供重试。

v100 结合首次创建时间、原水位及可核实的模型输入，区分旧采集器用于静默的完成位与真实交付。未能证明打开的历史记录继续静默。来自 v99 页面且确实展示过的详情可以在升级后继续确认。
