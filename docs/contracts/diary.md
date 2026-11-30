# 双作者日记与开窗携带

Mariposa 保存日记正本。estómago 的网页、模型工具和开窗资料均通过 Mariposa 能力读写，不在本地另存一份可编辑的日记正本；既有冻结窗口载荷可以包含当时实际携带的日记。

## 内容与身份

- 宿主用户和char都可以写新日记、修改任一方的日记、选择或取消任一方日记的 pin。
- 创建时由 Mariposa 确定作者和真实写入时间。`written_date` 由 `created_at` 按上海时区派生；正文可以回忆过去，写入日期不能回填。编辑保留原作者和创建时间，并记录实际编辑人。
- 日记可以附 `our_words`，每条包含说话人和文字，不要求关联聊天原文。编辑省略 `our_words` 保留原组；提供数组则更新整组，已有条目可带 `word_id`。
- 编辑必须提交 `expected_version`。冲突返回当前版本，不能覆盖并发修改。日记不提供删除入口；取消 pin 只取消携带。
- pin 是两人共享的集合：总计最多 10 条，其中宿主用户写的最多 5 条。char写的没有额外个人限额。达到上限后，先明确取消已有选择，再选新的一篇，不自动替换。

## 接口与模型入口

| estómago 入口 | Mariposa 能力 | 约束 |
| --- | --- | --- |
| `GET /api/v1/calendar/diary` | `memory.diary.list` | 支持作者、`pinned` 与游标分页，返回全局 `pin_summary` |
| `GET /api/v1/calendar/diary/:id` | `memory.diary.get` | 读取完整正文、原话和当前版本 |
| `POST /api/v1/calendar/diary` | `memory.diary.owner.create` | 已鉴权 owner 路由，作者固定为宿主用户 |
| `PATCH /api/v1/calendar/diary/:id` | `memory.diary.owner.update` | 已鉴权 owner 路由，保留原作者 |
| `POST /api/v1/calendar/diary/:id/pin` | `memory.diary.owner.pin` | 已鉴权 owner 路由，body 为 `{pinned: boolean}` |
| `diary_read` | `memory.diary.list/get` | 主动翻阅，`action=list/get` |
| `diary_write` | `memory.diary.create/update` | `action=create/update`；新日记作者为char |
| `diary_pin` | `memory.diary.pin` | 选择或取消下一窗携带 |

网页写入必须带 `Idempotency-Key`；模型写入必须带 `idempotency_key`。网络中断、服务端错误或尚未确认的执行结果需要沿用同一键和同一份内容重试。首次提交遭遇请求体超限（413）可直接缩短草稿。确认时若遇限流，仍保留首次操作键及内容；Mari 对该操作键返回事务回滚证明后，页面才重新开放编辑。版本冲突可读回最新版本，保留草稿对照修订。重放返回已存在日记的标识时，继续编辑该正本，不再发起第二次创建。

网页 payload 和模型 schema 都不接受作者、写入日期或 actor。owner 专属能力只在 Mariposa 明确授权的 `estomago_builtin` 宿主 HTTP 绑定中可用，既不向 MCP 暴露，也不接受 MCP 调用。estómago 模型目录只注册上表三个普通日记工具。默认常驻工具数量不变，新工具沿现有目录发现流程按需加载；旧窗口仍使用其冻结目录。

业务输入 schema 来自 `integrations/mariposa/contracts/capabilities.v1.json`。模型成功回包保留日记 ID、版本、作者、写入日期、标题、正文、原话三字段、pin 状态、名额和分页；不夹带普通记忆的发生日期、补档、原文绑定等元数据，也不裁切正文。

## 开窗与自动取数边界

所有日记都退出普通召回和近三日 `memory_days`。每日心跳从 `memory.list` 抽取普通记忆时，也排除 `categories` 含 `diary` 的条目；升级前已冻结的日记选择不会继续作为心跳卡自动带出，已经交付的历史仍可显式查看。

只有 pin 集合通过 Mariposa `bootstrap.get(profile=estomago)` 的 `diaries` 段进入开窗。该段包含 `items/count/total/next_cursor` 与两个名额上限；首包没有足够字节时可返回空 items 和 `diaries_offset=0`，宿主继续取页。

- 日记列表续页用 `bootstrap.next(section=diaries)`；正文与原话沿既有 `section=memory_item` 协议续取。
- 原话的 `item_offset` 数原话条目，`char_offset` 数该条内的 Unicode 码点。宿主展平同一说话人组中的多个 texts，按游标拼回单条长句，不把组数误当条数，也不把续段显示成另一句话。
- 续页必须属于同一快照和资源。pin、正文或原话变化导致快照失效时，整包重建；超时、分页上限或局部缺段如实披露，不把不完整正文缓存为完整。日记不会计入普通召回的已送达覆盖范围。
- 成功开出的窗口冻结其开窗资料，之后改 pin 在下一窗生效。准备或提交失败尚未形成真实窗口；重试前清理该会话的 pending 缓存，重新读取当前 pin 集合，不能沿用失败前的选择。

实现落点为 `modules/memory/diary.ts`、`server/routes/diary.ts`、`integrations/mariposa/bootstrap-pages.ts`、`runtime/window-bootstrap.ts` 和 `runtime/supervisor.ts`。网页模块由 `server/home-assets.ts` 明确注册 `/home/diary-notebook.js`。

## 验证入口

`tests/integration/calendar-cross-repo.test.ts` 使用隔离的真实 Mariposa HTTP 服务验证双方写入、幂等、编辑保留作者、双方互 pin、真实静态模块路由，以及长正文和长原话完整进入开窗。`bootstrap-pages.test.ts` 验证同说话人分组、条内游标、分页缺口、快照失效和日记不参与召回覆盖；`carry-assembly.test.ts` 从公开换窗/选集恢复入口验证准备失败后重新读取 pin。

`heartbeat-source-adapters.test.ts` 与 `heartbeat-diary-exclusion.test.ts` 验证自动心跳排除日记。`calendar-audit-remediation.test.ts` 执行实际网页源码，验证编辑、幂等重试和冲突保留草稿。工具目录 golden 与自然意图测试核对新工具的真实可发现性及旧窗冻结边界。
