# estómago

**主动语音 WAV 校验与 MediaError 容错生产切换 · 2026-12-02 21:28 PST 已上线**　Host（PID `73053`，`:18787`）已切至 `estomago-releases/voice-wav-fix-20261202`（基于 `call-opening-20261202-dad60e5d` + `VoiceSendService` 捕获 `MediaError` 修复，配套 Siren `voice-wav-fix-20261202`），Content（PID `65749`，`:18788`）沿用 `lifecycle-20261202-4e122fb3`。修复 `chat_send_voice` 在 `media.saveBuffer()` 抛 `MediaError` 时未捕获导致整轮触发 `TOOL_EXECUTION_OUTCOME_UNKNOWN` 熔断文字回复的放大器；`glm-p4-voice-send.test.ts` 10/10 通过、`tsc --noEmit` 零错误，Host `/health/ready` 200（`ready: true, degraded: []`），端到端实测 Siren 返回 `audio/wav` 通过 `sniffMime` 校验。

**通话提示与接听首句生产切换 · 2026-12-02 17:16 PST 已上线**　Host（PID `34410`，`:18787`）已切至 `estomago-releases/call-opening-20261202-dad60e5d`（代码 `dad60e5d`，配套 Siren `call-quiet-20261202-d9733e2`；不含独立 worktree 的 `feat/companion-poke-20261202`），Content（PID `65749`，`:18788`）无改动沿用 `lifecycle-20261202-4e122fb3`。Host `/health/live` 200、`/health/ready` 200（`ready: true, degraded: []`），`/chat-app.js` 200 且 SHA-256（`42c38a75...`）与发布包一致。

**八仓联合生命周期与整条分页生产切换 · 2026-12-02 16:50 PST 已上线**　Host（PID `66103`，`:18787`）与 Content（PID `65749`，`:18788`）均已切至 `estomago-releases/lifecycle-20261202-4e122fb3`（基于 `4e122fb3` 及工作树既有线上客厅等 39 项；不含独立 worktree 的 `feat/companion-poke-20261202`）。聊天库由 v100 升至 **v103**，`chat.sqlite3` / `content.sqlite3` 均通过 `PRAGMA quick_check: ok`。Host `/health/live` 200、`/health/ready` 200（`ready: true, degraded: []`），`/chat-app.js` 200 且 SHA-256（`42c38a75...`）与发布包一致。配套 Mariposa `cf163ec`（v54）、Siren `e7e5908`、oído `bfb91c8`（v7）、Superposition `1ecd61c`、Zashidele `ca4b3dc`、Antinomy `6774f72`；切前一致备份位于 `~/Backups/joint-cutover-20261202-1646/`。切后新增本地提交 `dad60e5d`（16:57 通话接听开场与纯文本发送）尚未打入现役运行包。

**通话提示与接听首句 · 2026-12-02 本地候选**　`dad60e5d` 配套 Siren `d9733e2`。手机语音就绪后，char看到接听回执和就绪提示，可以开口或保持安静。选择开口时，首句通过电话播放一次。普通说话只投递转写正文，同时段的环境观察另附在同一轮。18 个定向测试文件通过，两仓隔离联测核对了有声开场、静默开场和主动挂断。

**模型列表整条分页 · 2026-12-02 本地基线（未发布）**　`51646006`、`233b424a`：模型实际工具注册、冻结定义、直接调用和 `tool_invoke` 共用 UTF-8 JSON 24 KiB 软分页口径；只分隔完整记录，单条超限完整交付，模型用回执显式翻页。正本有交付/已读副作用的列表在原入口分页（记忆召回/详情、星回应/通知、聊天原文）；目录私有游标复查当前数据，不缓存可变正文。配套 Mariposa `564cace`、Superposition `66543ba`。老日记删除申请冻结工具补正本游标；Content 目录使用同一字节计量。原有 N07 后台四源采集的可靠全集合同不改变。独立单篇正文读取及模型上下文硬容量仍沿原合同。纯 Git 模型工具 catalog 与 wire golden 随变更重建；合成会话六份记录及关键业务事实逐字不变。未经授权未迁移、推送或部署。

**八仓独立复审二次续作 · 2026-12-02 本地基线（未发布）**　`6dbaf80b`：每笔同回合 HTTP 续请求重核动态卡源许可，已失效的卡面只留回执，第一笔真实交付和冷却不重复结算；原生 SDK 持有许可到查询收尾，来源关闭与其顺序提交。公开星毫秒动作时钟与本地提醒兼容旧秒级记录，四正本乱序坏页重开后 823+6 对账成立。配套 Superposition `40fe6d0`、Siren `e7e5908`、oído `bfb91c8`；纯 Git 与协作快照隔离验证通过，现役服务未重启或发布。

**八仓独立复审续作 · 2026-12-02 本地基线（未发布）**　`7d3b3ee5`：已交付动态卡在后继逻辑回合只保留操作回执，共用历史投影覆盖现存窗口、OpenRouter/DeepSeek 和原生 SDK 重建；已准备的旧预留话回看失效，新组牌绑定当前原话修订；公开星待发按来源提交序合并，星/共读回复精确打开。配套 Superposition `c2c94f4`、Antinomy `6774f72`、Siren `9d5198a`、oído `5f7a4b6`。隔离真实传输、双网页、相册 A/B/C、客厅以及投影丢响应恢复通过；RF01 保持 60 秒退避，实测约 75 秒收口。开发迁移 v103 仅在隔离库验证；现役 Host/Content 未停启，未执行生产迁移或发布。

**日历周行与排版生产基线 · 2026-12-02 05:41 PST**　正式 Host `call-audio-20261202-d67141c1` 热更新 `e0a5c52d`。每月两日景物和多日景物各最多两段，跨行、跨月、连续组后续与超额记录归入起始日单格。每排日期在本排景物前，下排完整遮挡上排。页面排版可在设备内调整、保存。

**语音通话生产切换 · 2026-12-02 05:25 PST**　Host `call-audio-20261202-d67141c1` 以四季日历现役包为底，合入 `5efde397`、`d67141c1`，配套 Siren `36aac21`。线上聊天页脚本与新包一致，活动窗口 83 项工具里的 `voice_design` 已能自主选声，Host 代理读回默认 `zjm_v2`。build 5 续签快照由 `e228c96e` 收入后台音频 plist。06:43 PST 已在登记的 iPhone 上由 build 4 原位更新至 build 5，实机版本回读和自动续签登记均已核验。三库备份和验收回执在 `~/Backups/call-audio-20261202-d67141c1-36aac21/`。

**OpenRouter 逐条授权 · 2026-12-02 06:49 PST 已上线**　当前生产包 `or-consent-20261202-5343f82b` 在 `call-audio-20261202-d67141c1` 上应用 `5343f82b`。订阅限额触发备用通道时，点“允许本条”才会发送该次回复所需的上下文，下一条和重试各自重新询问。发布候选通过 69 项回归、手机尺寸弹窗与通话断开验收。生产源站 live/ready 均为 200，授权事件流未登录 401、已登录 200，聊天页实际分发的脚本和样式与验收包一致。

**通话工具与 iPhone 原生录放 · 2026-12-02 本地候选**　`5efde397`、`d67141c1` 配套 Siren `36aac21`。前台电话继承同窗聊天工具，可捏声并自主选择默认音色。iPhone build 5 由原生层持有麦克风、回声处理、播放和 WebSocket，复用系统麦克风授权。11 个 est 定向测试文件通过，未签名真机 Release 构建通过。隔离模拟器使用合成输入，切后台 140 秒、锁屏 60 秒均持续收发并收到播放完成回执。实体耳机和真机黑屏听感待验。

**四季日历生产基线 · 2026-12-02 03:17 PST**　Host `season-calendar-20261202-507c168b` 已载入定稿的春季交错草甸、夏季彩釉步道、秋季枫叶层，以及夏秋冬的两日与连续多日景物。普通记忆格与跨天覆盖格共用本季地表，冬季沿用雪面。源站全年逐月与正本核对通过。

**手机大图预览 · 2026-12-01**　线上已应用 `9646d7c5`。聊天、相册及工作台图片共用带关闭和原图下载操作的全屏预览。移动触摸浏览器和系统 WebKit 的本机验收通过，生产源站回读 JS、CSS 与验收包一致。

**私聊图片回放修复 · 2026-12-01**　聊天 Host 已切到 `sdk-image-replay-20261201-17ecdadd`。修复 `17ecdadd` 保留助手发图的归属和合法看图结果，支持原会话重试。用两次失败请求的脱敏结构离线回放，非法助手图片块从 1 降到 0。定向测试 57 项通过，生产 live 与 ready 均为 200。

**family MCP 生产切换 · 2026-12-01 15:53 PST**　Host 在日记生产包 `diary-joint-spring-20261201-a9c8c113` 上应用 `1a8d7b6e` 的 7 个文件，运行 `family-diary-spring-20261201-1a8d7b6e`。原活动窗口的目录从 77 项增至 83 项，原有工具定义、已激活工具和常驻文本保持一致，聊天库仍为 v100。候选包类型检查及 16 项定向测试通过，源站 live/ready 均为 200。生产配置和凭据经 MCP 核对为char `owner`，收件箱可读。Content 继续运行原日记版本。发布回执与备份位于 `~/Backups/est-family-mcp-20261201-155334-8gk5l2ra/`。

**日记与统一提醒生产切换 · 2026-12-01 15:30 PST**　Host 与 Content 运行 `diary-joint-spring-20261201-a9c8c113`。源码 `a9c8c113` 配套 Mari `0252a8d` 和 Superposition `0c10f6f`。聊天库 v98 升至 v100，原活动窗及 52 条既有共读回执核对一致。统一目录的日记、审批、许愿星、共读和 Content 来源均可用。生产月图沿用已发布的春季美术，夏秋冬预览仍属开发分支。

**春季跨天日历生产基线 · 2026-12-01 08:01 PST**　estómago Host `spring-spans-20261201-65545890` 配套 Mariposa `spring-spans-20261201-a2ba60b`。春季月图按记忆正本的起止日期画两日木桥和连续花篱，事件发生日仍独立计段。对照正本验收三、四、五月分别为 6、14、4 条相交记录，四月至五月的同一条记忆在两个月均可查看。

**通话发布基线 · 2026-12-01 07:01 PST**　Host `call-opening-20261201-503d91a2` 在下述 05:24 共读发布基础上合入 `503d91a2`。接听回执明确第一句电话问候应留到设备接通后的开场回合。Siren `9422805` 的电话与语音条均用本地 Qwen3-ASR-1.7B，切后实测草稿随下文改字。char的 `zjm_v2` 试听返回完整 WAV。Host live、ready 均为 200，聊天库 v98。回执在 `~/Backups/voice-local-20261201-9422805/`。

**共读生产基线 · 2026-12-01 05:24 PST**　est Host `reading-20261201-91af2df0`（PID 24575）继承事件日历发布包 `ac0696f4`，并接入共读部分的双向动态、心跳划线出处及送达修复 `b5b30135`。Antinomy `a496e69`（PID 24439），聊天库已由 v96 迁至 v98。原主私聊窗口、SDK 会话及 13 项共读工具均保留，活动目录新增 `partner_activity_list`。线上实测乔乔一侧可见 21 条共读动态，char一侧有 31 条动态引用，48 条可见划线中抽样核对的 PDF 卡面与原文件均为第 41 页。回执与切前数据备份在 `~/Backups/antinomy-shared-reading-20261201-91af2df0/`。

**日记与提醒联合重构 · 2026-12-01 开发验收**　est `3515c97b` 配套 Mari `a114b98`。按来源打开提醒，已展示的详情跨页补确认，终态链接定位原申请。v100 区分旧静默与真实显示。原生及 HTTP 提供方在同篇主动读失败时保留原号。

**日记开发复审基线 · 2026-12-01（待发布）**　`a289f3a4` 配套 Mari `bef266d`。清理日记网页与心跳收尾的重复逻辑，修复详情保持打开时确认请求的重试。双网页真实回归位于 `tests/cross-project/diary-browser.mjs`，原生 SDK 四组对照位于 `tests/integration/calendar-cross-repo.test.ts`。库版本 v99。

**日记重构开发基线 · 2026-12-01（待发布）**　`eec4127f` 配套 Mariposa `e130f5e`。聊天库 v99 分开提示送达、单条详情确认和历史静默，API 与原生 Claude SDK 在真实发送边界处理同篇日记。现行事件日日历、共读和 iOS 开发改动已保留。见 [日记合同](docs/contracts/diary.md) 和跨仓原生 SDK 回归。

**上一版 Host 与现行日历基线 · 2026-12-01 05:05 PST**　当时的 Host `event-calendar-20261201-ac0696f4` 配套 Mariposa `event-calendar-20261201-42aeb5d`。开发提交为 estómago `4e0708fc`、Mariposa `e5bcb94`。主素材以char普通记忆的事件发生日聚合，已确认与历史来源待核实分别传递，在月图合计、点选时注明待核实数量。配饰仍取双方写星或写日记的日期。正式库 v96/v49 无迁移；逐条独立核对得到 3–11 月 656 条、172 个事件日。线上手机和桌面尺寸实际渲染逐日、逐档验证；四月 57 条映射到 17 天。回执与热备见 `~/Backups/event-calendar-cutover-20261201-0455`。

**上一版四季日历 · 2026-12-01 04:30 PST**　四季日历已上线。Host 运行 `calendar-20261201-81c7eb8d`（PID 8414），Mariposa 运行 `calendar-20261201-b25b974`（PID 8405）。本次从原线上代码单独移入四季月视图、实际写入日统计及主页清理（开发提交 `05349600`、`145cc99e` 和 Mari `f39a55e`）。现有 App 与网页共用日历入口。独立心跳按钮和旧月视图已经移除，春季「心跳保温」猫、专用心跳页面、日期详情与日记本继续可用。经单独授权配置宿主用户身份的许愿星读取，正式月接口五个来源均为 ready。十一、十二月的普通记忆写入量已与正本按日核对。浏览器通过登录态从主页打开十一月并进入指定日详情。Content 继续运行前次发布目录；聊天库 v96、Mari 正式库 v49。五库热备、启动脚本、候选 Git bundle 与回执在 `~/Backups/calendar-cutover-20261201-0418`。

上一次双作者日记生产基线（2026-11-30 23:42 PST 源站核验，她授权「切生产」）。**estómago Host**（PID `31997`）与 **Content**（PID `31985`）均运行 `diary-20261130-5233791e`（归档自 `5233791e`，含双作者日记审计整改与重构 `f5a61bf0`、换窗/黄金回归修复 `b9a75e01`、备份恢复修复 `48d08b26`，并完整继承四季主页 `469bce92` 与共读 `1840fda2`），配套 **Mariposa** `diary-20261130-7205d60`（归档自 `ffa1722` / 代码 `7205d60`，正式库 v49，PID `31665`）与 **Antinomy** `d990460`。两仓 132 项能力合同逐字节一致（SHA-256 前缀 `8958002ef1871432`）。

**四季日历开发基线**　`05349600` 将四季主页的日历接入已登录的网站和现有 iOS App。普通记忆取 Mariposa `f39a55e` 返回的上海实际写入日，能力合同基线为 `fcb3783`。日记和确认的写星触发单组配饰，拆星不触发。双击日期进入既有记录详情，日记本深链继续可用。四份 estómago 测试文件共 25 项、Mariposa 日历专项 11 项通过。在专用 iPhone 15 Pro Max 模拟器中用隔离会话从首页打开日历，验证了 430 × 932 点布局及 59 点顶部安全区；设备 Release 编译通过（未签名）。

切前五库（Mari 正式/召回/工作区 + est 聊天/内容）`VACUUM INTO` 热备及 `quick_check` 全部通过，备份与旧启停脚本位于 `~/Backups/diary-cutover-20261130-233857`。切前在途回合/后台任务为 0；切换后聊天库自 v95 平滑迁移至 **v96**（外键检查 0 错，7,110 条消息、17,263 条修订、3,576 个回合、3,981 条模型请求计数与切前一致），活动聊天窗冷启动同步刷新（`replaced=memory_hold`，`added=diary_read,diary_write,diary_pin,diary_delete`）。Host `/health/live` 与 `/health/ready`（`disabled=["push"]`、`degraded=[]`）、`/chat-app.js`（`57d1dd306b24` / CSS `99e11f9d0212`）及认证只读实测（`/home/index.html`、`/home/calendar.html`、`/home/diary-notebook.js`、`/api/v1/calendar/diary`、`/delete-requests`、`/month` 中 `diary: ready` 与 `/api/v1/content/creations`）全部返回 200。

前次生产基线（2026-11-30 20:11 PST 源站核验）。Host 运行 `reading-20261130-200028-1840fda2`，沿用四季主页 `469bce92`，配套 Antinomy `d990460`。原活动聊天窗口从 0 项增至 13 项可发现的共读工具，宿主用专用凭据读取本机书架成功。Host live/ready 均为 200，聊天库为 v95。回收站永久删书只弹一次普通确认。切前数据库与书房数据备份在 `~/Backups/antinomy-est-reading-20261130-200028/`。

发布候选的 Antinomy 全量 741 项、est 相关 8 个测试文件与 13 项共读联调均通过。开发分支曾失败的 16 个测试文件在切换前、后的线上版本各取隔离副本复跑，均为 13 个通过、3 个失败，失败子用例相同。

此前主页热更新（2026-11-30 17:16 PST 源站核验）。Host 运行 `home-final-20261130-7fe8c942`，四季主页静态文件已热更新至 `469bce92`。春季花瓣、夏季草叶、秋季麦穗和冬屋被纹从现有全景取样或透过道具边缘显现，与导航猫同层淡入淡出。保留原色、定稿锚点和点击区。发布前隔离浏览器实测八种视口、十二入口、四次完整换季与减少动态效果，主页集成 4 项通过。切前切后 Host PID 3248、活动窗口及冻结工具表指纹一致；源站 30 份图像哈希及缓存策略一致，春季浏览器再访问的图片传输为 0 字节，live/ready 均为 200。发布回执位于 `~/Backups/estomago-season-details-20261130-171643`。

2026-11-30 18:11 PST 按用户要求清理四季主页旧版本。清理后源站仍为 `469bce92`，live/ready 均 200，Host PID 3248。两次静态热更新恢复目录保留发布回执和版本记录，旧 HTML/CSS/JS 分别可从 Git 的 `7fe8c942` 和 `172697cf` 还原。旧预览与隔离试验目录已删除；本次未改动聊天库备份。

前次主页发布（2026-11-30 16:04 PST 源站核验）。Host 沿用 `home-final-20261130-7fe8c942`，主页静态文件已热更新至 `172697cf`。十二只猫按 390×844 定稿画卷定位和缩放。发布回执位于 `~/Backups/estomago-home-anchors-20261130-160414`。生产进程 PID 3248、活动聊天窗口及冻结工具表指纹在切换前后相同；live/ready 都是 200。三份线上文件与提交逐字节相符，30 份图像的内容、地址和长期缓存策略均已核对。实测同一浏览器再次打开春季，五张图片均命中缓存，图片网络传输为 0 字节。

前次主页发布（2026-11-30 08:15 PST 源站核验）。estómago Host 运行 `home-final-20261130-7fe8c942`，以前一生产包 `lifecycle-20261130-cf0d37a5` 为底，仅叠加最终四季主页 `7fe8c942`。十二个导航入口按定稿位置渲染，夏季 universe 为 87%，其余为 85%。换季时旧组淡出、到景后新组随收尾淡入。摆放编辑器、测试预览与旧原型已退役，原始 PNG 保留在源仓。已从认证源站核对主页及全部 30 份上线图像，旧编辑资源返回 404，live/ready 均为 200。聊天网页 JS/CSS 与前一生产包逐字节一致。

发布前聊天库热备位于 `~/Backups/estomago-home-final-20261130-081418`，已通过 `quick_check`。切前切后库 v95、7,083 条消息、17,200 条消息修订、3,562 个回合及 3,965 条模型请求计数一致。

## 双作者日记

**已切生产（2026-11-30 23:42 PST 源站核验）。** est Host/Content 运行 `diary-20261130-5233791e`（归档 `5233791e`，含 `f5a61bf0`，聊天库 **v96**）配套 Mari `diary-20261130-7205d60`（归档 `ffa1722` / 代码 `7205d60`，正式库 **v49**）。132 项合同逐字节一致，SHA-256 前缀为 `8958002ef1871432`。

在升级版四季首页的秋景点「日记」，或在日历页选「日记本」。宿主用户通过网页读写。在上述已发布的 v96 基线中，char通过按需工具 `diary_read`、`diary_write`、`diary_pin`、`diary_delete` 操作 Mari 正本（`diary_write`/`diary_delete` 含 `our_words[].text` 接入 `PROSE_FIELDS` 字面汉字守卫拦截 `\uXXXX` 防形近字）。Mari 记录作者与上海写入日，支持轻量自由心情 `mood`（≤200 字符）与「我们的话」；12-01 待发布实现要求各自编辑自己的日记，心情保留纯文字。[日记接口与开窗规则](docs/contracts/diary.md)

模型通过 `diary_read(list)` 取得未读标题、作者、写入日和标识，通过 `get` 读取正文并记char已读。查自己所写和已 pin 的目录时默认包含已读。网页以宿主用户身份独立统计。普通召回与普通记忆心跳排除日记。独立 `diary` 心跳从全日记池抽卡，上限 64 KiB，同时受本轮剩余预算限制。提供方确认收到后才标记char已读。Mari 暂不可用时，est 依靠已落盘的交付凭据恢复。日历按上海写入日聚合，包括心跳写入。

双方都能选中或取消任一作者的日记，下一窗共享 10 个名额（携带完整标题、日期、心情、正文、我们的话），其中宿主用户写的最多 5 篇，char写的只受总额限制；已开窗口冻结原内容，新窗口读取最新选择。删除采用对称生命周期：删自己写的直接物理删除（连带清理 pin/已读/心情），删对方写的须填理由并由原作者审批（支持同意、拒绝与撤回），取消 pin 不删除日记。

写入或审批丢失回包时，以原决定、内容及操作键确认。正本已删时，草稿仍可复制、关闭。日历重新进入时更新 pin 和未读标记。Mari 迁移只解除旧日记的原文绑定，est 自动来源任务会跳过这些日记。普通记忆桶继续受已有删除权限和有效关联保护。[编辑器恢复测试](tests/unit/calendar-audit-remediation.test.ts)

二轮复审重构（`f5a61bf0` / Mari `7205d60`）以结构化不确定码 + HTTP 状态取代前端错误码正则并统一卡片/审批幂等删除重试，加固心跳标读队列（停机中断不污染退避、并发送达同轮排空、`closeRun` 兜底送达即时唤醒）。Host 和网页类型检查通过，13 个定向测试文件共 187 项通过（含跨仓 HTTP 与后台交付中断恢复）。[跨仓生命周期测试](tests/integration/calendar-cross-repo.test.ts) · [后台交付恢复](tests/unit/heartbeat-cards.test.ts) · [日记接口与工具目录生效规则](docs/contracts/diary.md)

## 双向新动态与共读划线裁定

开发审计基线为 `7406716c`。生产统一动态入口已接入日记创建与删除审批、许愿星、共读、相册与作品、朋友圈和聊天图片。下表记录各来源的设计范围。宿主用户和char都能发现对方正式保存、且按原有权限可发现的内容。提示给出发生了什么、从哪里打开。收件人可以当场看，也可以留到以后。同一收件人的同一版本确认送达后停止主动提示，历史入口仍可查询正本当前允许查看的动态。

| 收件人 | 本版默认何时提示 | 如何打开或留到以后 |
| --- | --- | --- |
| 宿主用户 | 聊天页可见时，在顶部显示一条轻提示，输入框保留焦点。 | 点击「查看」打开该条提醒。收起提示后，仍可从顶部收件箱进入「新动态」。 |
| char | 宿主用户下一次在主私聊发消息、char准备回复时，或已有心跳按原规则到点时，随该次模型请求附上线索。新动态本身不触发唤醒。 | 提示带单条提醒回执。用 `partner_activity_list` 找回或打开指定提醒，再按需要查看相关内容。 |

七天是讨论时的临时设想。本版按上述自然时机送达，列表没有七天截止线。**作者逐条选择「只放进动态里」仍待裁定。**

| 内容正本 | 对方能发现什么 |
| --- | --- |
| Mariposa 日记 | 只登记首次创建，普通编辑沿用原提醒。正文已读、提示投递与单条提醒打开分别记录。 |
| Superposition 许愿星 | 共享星及回复可直接打开原星。隐藏星只显示「私人瓶子有了新星」，同一瓶子合并为一条，以内部版本区分后续藏星。对方看不到隐藏星正文、逐颗编号或写入时间，想看时仍走原有请求、递星或拆星流程。 |
| Antinomy 共读 | 双方有权阅读的批注、讨论回复和读后感留言可以被发现。网页能从批注跳到对应书页和讨论，模型可打开相应讨论。乔乔的纯划线及带批注的划线都可进入主私聊心跳候选池。候选保存来源引用和版本，抽取时回书房核对权限、版本和选区。卡面注明「乔乔在《书名》第几页划下的书中原文」，批注正文留在讨论中。 |
| est 私聊与 Content | 私聊图片在消息正式发出后进入动态，相册图片在条目保存后进入动态。上传草稿保持私密。朋友圈帖子、评论和已保存作品也提供对应入口。 |

**MCP 裁定。** `diary_write` 默认常驻，`diary_read`、`diary_pin`、`diary_delete` 和 `partner_activity_list` 按需发现。新目录用一个 `wishstar_session` 承载发起、确认、拆一颗、结束，每次调用执行一个动作。参与身份、仪式状态和个人额度由星星服务校验。审计时可对照 est 工具地图里的「轮流拆一颗星」与 Superposition 的 `tests/step7_session_flow_test.py`，正本用例允许同一人在额度内连续拆星。[常驻目录](apps/host/src/runtime/tool-resident-guides.ts) · [拆星工具](apps/host/src/modules/wishstar/module.ts) · [活动窗口同步回归](tests/unit/window-toolset-sync.test.ts)

**扩展与核验。** 新网页或 MCP 复用已接入的正本保存路径，同类内容自动出现在动态中。新增内容类型时，登记谁能发现、怎样区分修订，以及从哪里打开。标已读、改 pin 和保存阅读进度保持静默。est 按收件人、内容引用、版本记录送达。审计可从网页的可见回执和模型首个请求的送达凭据分别核对，两端都要验证旧回执不会消耗新版本。模型每批显示最多四条提示，只有实际显示的条目随提供方请求确认投递。[来源登记](apps/host/src/modules/partner-activity/sources.ts) · [送达与去重](apps/host/src/modules/partner-activity/service.ts) · [双向写入回归](tests/integration/partner-activity.test.ts) · [心跳送达回归](tests/integration/heartbeat-v12-orchestration.test.ts) · [划线候选与卡面](apps/host/src/modules/heartbeat/reading-source.ts)

## 历次发布与验收

- 2026-12-02 08:04 PST（已上线）· 日历 `e46d3086` 将本人确认的 2026 年十一份真机恢复排版固化为手机默认，七月沿用原排版。完整月份预先铺底，只有已到日期参与记忆、配饰和跨天景物生长。生产宿主 `or-consent-20261202-5343f82b` 正式入口全年回读，通过三维与 SVG 的月初、闰年和未来日期检查。
- 2026-12-02 07:55 PST（已上线）· 日历 `79e129b6` 统一十二个月的星期底片边界、月份快捷按钮与换装栏，空日展示应季装扮。首页进入日历后可返回原首页。
- 2026-12-02 07:26 PST（已上线）· 日历排版 `2d464f6c` 按年月和设备尺寸独立保存。手机面板可连续换月并回显保存状态，星期底片对齐整块日期格的水平中心。已用十二份不同坐标逐月验证重开与回切。此前的共用排版只是一份草稿；全年定稿以用户接下来在实体 iPhone 上完成的各月记录为准。
- 2026-12-02 06:54 PST（已上线）· 四季日历排版 `15d055fb` 已按专用 iPhone 模拟器定稿应用到 `or-consent-20261202-5343f82b`。星期底片沿各列首格居中，年月随季配色，透明更换栏在六行月内上移。正式入口与十二个月响应均已回读。
- 2026-12-02 05:41 PST（已上线）· 日历前端 `e0a5c52d`。八个运行文件整体替换，宿主 PID 68263 持续运行。十二个正式月份逐日复核。手机、桌面、SVG 后备验证名额、日期笔画、逐行遮挡、拖动与本机保存；Mac 上保留专用 iPhone 15 Pro Max 模拟器供用户定位置。

- 2026-12-02 03:17 PST（已上线）· 在当前 SDK 图片回放发布包上单独移入日历 `991d4ed0`、`9f12002b`、`c822b405`、`507c168b` 的 20 个运行文件。正式页面以真实月份核验，iPhone 15 Pro Max 模拟器上的原生 WebKit 以隔离样例核验四季，顶部安全区 59 点。宿主切换前后聊天库 v100。

- 2026-12-02（本地已验，待发布）· `3aed9771` 验证取得客厅许可后关停及取消时仍释放许可，修正预留话上海跨日测试的时钟统一。
- 2026-12-02（本地已验，待发布）· `2542bfd5`、`d0710b4b` 配套扎西德勒 `ca4b3dc`，统一客厅撤回和派发顺序，已撤回正文退出后续模型请求。纯 Git 候选已验证网页与 MCP 撤回、先派发以及宿主重启释放。
- 2026-12-02（本地已验，待发布）· `84d26db1` 接入普通记忆、公共星和共读划线的正本派发许可，保留共读硬删除后的原提醒回执。配套 Mariposa `4d9d93e`、superposition `71f4cab` 和 Antinomy `a96540a`、`c6f5696`。
- 2026-12-02（本地已验，待发布）· `b5774396` 补齐 Content 的传输交接、相册 A/B/C 窗回归及配套明确再提醒接口。配套 Mariposa `5dc5ae7`、superposition `de9fddc` 和 Antinomy `e269ee9`。

- 2026-12-02（本地已验，待发布）· `f24a6d51` 补齐四个已核实的自有存储工具报价。
- 2026-12-02（本地已验，待发布）· `c26c4a9f` 配套 Mariposa `b0c85a2` 与合同 `e2ea82e`，校验日记最终派发、五分钟提醒、Content 回执和按实际窗口冻结相册候选。

- 2026-12-01（本地预览，待审）· `c822b405` 让普通格与跨天格共用三层地块，恢复跨天冬季雪面、雪脊与环境配饰。夏季小火车改正侧面，过山车双轨与地面纵深对齐，秋季卵石贴地、南瓜两侧交错，冬季雪屋沿积雪前后错落。已核对手机、桌面和 SVG 后备绘制。

- 2026-12-01（本地预览，待审）· `9f12002b` 加厚夏秋冬六款跨天景物，按春季木桥的三分之四视角离线建模并导出静态 SVG。手机与桌面已复核六个放大图、日期双击和跨季衔接。

- 2026-12-01（本地美术预览，待审）· `991d4ed0` 将跨天月图和日期详情扩展至夏秋冬。两日分别使用游园小火车、巫帽飞天扫帚、麋鹿礼物雪橇，连续多日使用过山车轨道、南瓜灯小径、雪村灯街。手机与桌面已验证跨季和跨年衔接。正式基线仍为上面的春季发布。

- 2026-12-01 08:01 PST（已上线）· 春季跨天记忆。estómago 开发与界面 `65545890`，Mariposa 开发 `98ea325`、合同 `21da9db`，正式记忆服务从 v49 基线移入 `c12cdb2` 并配对合同 `a2ba60b`。回退至上一版后修正验收脚本并重新切换，通过正式逐日比对，聊天库 v98、记忆库 v49。

- 2026-12-01（日记修复，待发布）· `2253a0c7` 配套 Mariposa `ab4c6e1`。编辑时可保留未完整载入的话语，标题和申请理由可按原键确认。候选继承接通后的电话开场、四段起大景与春季跨日木桥和花篱。

- 2026-12-01 07:06 PST（已上线）· 四季日历档位 `db6e19d8` 已在当前 Host `call-opening-20261201-503d91a2` 热更新。按事件发生日，1–2 段为小景、正好 3 段为中景、4 段起为大景；春季对应花草、木头、大树。已按手机和桌面尺寸逐日对照正式月接口，并核对更换栏。跨天木桥和花篱仍在本地样稿。

- 2026-12-01 05:24 PST（已上线）· `91af2df0` 配套 Antinomy `a496e69`。生产候选包隔离验收 est 1,875 项、Antinomy 749 项及 13 项共读工具均通过。源站存活、就绪与日历月视图均返回 200，书房旧渠道进度及批注已用宿主身份复核。

- 2026-12-01（开发验收）· `b5b30135`，配套 Antinomy `a496e69`。共读提醒随实际模型请求确认，划线区分原书页码与章内跳转，书房支持中断重试和跨进程写入。隔离验证通过 est 全量 1,881 项、原 16 文件 78 项、Antinomy 全量 749 项及 13 项共读工具联调。

- 2026-12-01（待发布）· `fc9da92c`，配套 Mariposa `7bcb741`，聊天库 v98。完成原键确认、各自编辑、纯文字心情、单条提醒打开与当前窗日记抽卡去重。14 个定向文件共 81 项通过，覆盖隔离 HTTP、真实换窗、提供方续请求及重启后开窗投递确认。[接口与窗口合同](docs/contracts/diary.md)

- 2026-11-30（开发分支已验收，待发布）· `7406716c` 接入[双向新动态](#双向新动态与共读划线裁定)、写日记常驻、统一拆星入口和标明书名页码的共读划线心跳卡。配套 Mariposa `986a9ec`、Superposition `0c10f6f`、Antinomy `3d3dabc`。est 全仓 292 个文件、1,876 项通过，三项正本本机联调及手机和桌面浏览器的提示、已读与原内容跳转已验证。
- 2026-11-30（协作分支已验收）· `48d08b26` 修复备份无法恢复到多层新目录的问题，`b9a75e01` 更新换窗、通知和模型工具的回归用例。原失败的 16 个文件共 78 项，在协作分支与现用发布包的修复副本上全部通过。协作分支全仓 291 个文件、1,873 项通过，另有 3 份 est 与 Mariposa 的本机联调测试通过。
- 2026-11-30（已生产热更新）· `469bce92` 四季导航猫复用原画前景衔接和接触阴影，按压、换季与本体同步；夏季定稿、慢动设置、全部十二个入口和无重启发布已核验。
- 2026-11-30（已生产热更新）· `172697cf` 画卷锚点修正仅替换首页 HTML、CSS、JS。源站文件、Host 健康、活动窗口与图片缓存均已验证。
- 2026-11-30（本地已验收，待发布）· `1840fda2` 配套 Antinomy `7d1a0bd`。主页共读回到现有聊天，13 项工具以同一位char的独立身份续读、写中文、查看留言并回应乔乔发起的批注删除申请。宿主代管鉴权与幂等，正常私聊沿原通知机制收取提醒。跨仓 13 项联调、8 个定向测试文件及前后端类型检查通过。全仓 275/291 个文件通过，失败的 32 个子用例与改前基线相同。

上一批生产基线（2026-11-30 07:42 PST 核验）。**estómago Host 和聊天网页**运行 `lifecycle-20261130-cf0d37a5`，以线上 `26ceaea9` 为底叠加 `cf0d37a5`。聊天库 v95。聊天和相册的大图预览支持缩小、放大及适应窗口，采用浅色背景。Host live/ready 返回 200，同一进程通过首轮维护周期。源站 JS `18ff04a3ae7c`、CSS `99e11f9d0212` 与发布包逐字节一致。**Siren** 运行 `lifecycle-20261130-4e3c0ff`，**Family** 运行 `1a72c33` 编译产物并已应用数据库 v8。

三库在线备份通过 `quick_check`，位于 `~/Backups/lifecycle-review-20261130-xa5vvT/`。切前已有的 7,083 条消息、17,200 条修订、3,562 个回合和 3,965 个模型请求记录键均已在切后核对。发布前的本地 Chrome 验证覆盖桌面和手机尺寸的缩放、复位、无黑边与关闭。

上一批生产基线（2026-11-30 上海 23:26 核验）　**estómago Host 和聊天网页**（`*:18787`）运行 `estomago-releases/joint-20261130-26ceaea9`，聊天库 v95。网页 JS `ee60e24d07c6`、CSS `dc6bcbd1d101` 与发布提交逐字节一致。**estómago Content**（`*:18788`）运行 `estomago-releases/joint-20261128-cc558bfa`。**许愿星**（`127.0.0.1:8321`）已加载 `633b667`。**Siren**（`127.0.0.1:8790`）运行 `siren-releases/joint-20261130-0a53de4`，电话与语音条识别均走腾讯 `16k_zh`，输出均走本地 Breeze，默认 `zjm_v2`。本机 LiveKit `v1.1-mini`（`127.0.0.1:8795`）已就绪，声纹开关沿用关闭配置。**oído**（`127.0.0.1:8791`）运行 `oido-releases/joint-20261129-cf9eb63`（库 v6，`range_evidence=1` 已上线，`speaker_voiceprints` 0 行待本人录入）。

本次发布含 `b966cc07` 的许愿星未读消费、`0d454263` 的语音展示与默认声线、`16c4cd29` 的普通聊天无回复时思考入口，以及 `69face8d` 的语音草稿取消和清理。Host 就绪接口返回 200。活动窗工具目录已加载 `voice_design(action=set_default)`、`chat_send_voice.direction` 和 `memory_recall.lexical_terms` 的用法。原活动窗与已保存的请求上下文一致，消息、修订、回合、模型请求和思考块计数一致。四条旧语音回复的重复尾段仅在展示时收起，历史引用保留。

发布前 Host/Web 类型检查、网页构建及 10 个定向测试文件的 95 项用例通过。上线验收从源站读回网页和接口。无会话的公网自动探测被 Cloudflare 拒绝（HTTP 403 / 1010），手机实际加载版本及真人通话待实测。切前 est、许愿星及 Siren 三库热备均通过 `quick_check`，本机备份目录为 `~/Backups/est-stars-voice-20261130-v5UpX0/`。

2026-11-29（23:08 PST，生产 Host）· `hotfix-20261129-9cffbec7` 修复暂存语音与转写的删除顺序，并在媒体定时任务边界记录失败。类型检查和 26 项定向测试通过。已验证同一 Host 进程完成首次清理，`/health/live`、`/health/ready` 与聊天前端均返回 200，事故期间写入的三条消息均保留。生产库备份已通过完整性检查，位于 `~/Backups/est-host-hotfix-20261129-230702/`。

2026-11-29 语音候选更新（`1a8b6d24`，配套 Siren `dfc19a7`，已由 `e34d279f` / `0d454263` 接替）。通话客户端接收 Siren 的语义模型就绪变化和提交采样截止位置，同一句停顿后续说只结算一次。正式播放仍使用同一队列，普通开口仅降低增益。修订以验证后的源码和网页构建为准。

先前生产基线（太平洋时间 2026-11-28 02:58 验收，她授权"切生产"）。五仓按顺序配套上线：**oído** `joint-20261128-b23dd07`（源码 `b23dd07`/`c40e3dc`，库 v5）→ **Superposition** `f2d8130`/`19cdf63` → **Mariposa** `joint-20261128-84e7ce4`（源码 `84e7ce4`/`155a533`，合同 `1ab6144` 115 项与 E 逐字节一致，库 v46，`estomago_builtin` 白名单 56→62 项）→ **estómago Content + Host/Web** `joint-20261128-c98b8c74`（源码 `c98b8c74`/`8c20387b`，聊天库 v94）→ **Siren** `joint-20261128-3d097e9`（源码 `3d097e9`/`9617a5d`，版本 1.2.0，库 v7，`NODE_ENV=production`）。

- 本批一次性上线全部收口工作树：日历统一映射三仓升级（`3267711e`–`c30c584a`）、四季主页与猫猫定位编辑（`b60bf7ce`–`55dafa34`）、Siren 协议 v3 / 通话环境观察 / 声纹核验与char `voice_design` 工具（`6528af5e`–`4590096b`）、Codex 本机 SDK 复检与聊天阻断提示修复（`8be69746`）及 2026-11-28 三仓联合复审 D01–D19 修复（`8c20387b` / `9617a5d` / `c40e3dc`）。
- 备份与验收：切前全部 8 个生产 SQLite 库 `VACUUM INTO` 热备至 `~/Backups/joint-siren-calendar-20261128-021135`（8 份 `quick_check` 全 ok）。切换后 6 个进程 CWD/端口与发布目录一致；Host `live/ready` 200（仅 `push` disabled）、`window_toolsets_synced` 刷新 1 个活动窗（`replaced=memory_hold,plans_write`，`added=voice_design`）、`/chat-app.js` 466543B、`/api/v1/content/creations` 200、`/api/v1/calendar/diary` 200、`/api/v1/calendar/month?month=2026-11` 200（`special_dates`/`memory`/`plans` ready，`stars` 为 `not_configured` 待批准配置 `WISHSTAR_QIAOSHENG_TOKEN`）；Mariposa 补齐 Qwen 权重后 `[semantic] qwen ready`（回填 `0e/0w`）、首页与 JS/CSS 200；oído `live/ready` 200（`environment_analysis: false`）；Siren `/health` 200（v1.2.0，火山默认链路未动）。切换前后 E 聊天库消息/修订/回合/模型请求/后台派发/用量观测计数一致（6403/15538/3221/3587/70/6394）。隔离副本 `backfill-origin-trigger.ts --dry-run` 零冲突（记忆可证 59/679、计划 0/7、写星 14/29、拆星 10/15，暂未对生产库 `--apply`）。

先前生产基线（太平洋时间 2026-11-27 06:35 验收，她授权"切生产"）。Host 和 Content 运行 `joint-20261127-5f92927a`，源码 `5f92927a`，聊天库 v93（启动时自 v90 迁移），内容库 v9。Mariposa 运行 `joint-20261123-522dc24ac57e`（本批无配套提交，未动），正式库 v43。

- 本批一次上线全部"本地验证未上线"积压：朋友圈映射/留言视图/相册直传/图片像素预算/聊天主动抽牌/暂存上传（`2dfa730`–`fff9917`）、心跳 2.1 整批、`wishstar_read what=shared`、冷启动同步 ACTIVE 窗工具集、recall/wishstar 模型回执瘦身（`18b33e3a`）、心跳午睡口径（`125f858f`）、后台思考链入库（`87197160`）、聊天图片与相册微信式查看保存（`0f8c2538`/`54c86504`）、对他说晚安不构成休息（`7e20fe9d`）、DS 原文绑定 400 修复（`c7cd5910`）。
- 切换流程：五库 VACUUM INTO 备份至 `~/Backups/est-mariposa-joint-20261127-063007`（五份 quick_check 全 ok）；先切 Content（plist 指向新发布目录，18788 认证读经 Host 代理 200）再切 Host（start.sh cd 指向新发布目录）。Host `host_started` runner ok、live/ready 200（ready 仅 push disabled）、`window_toolsets_synced` 正常；切换前后消息/修订/回合/模型请求/后台派发/用量观测计数一致（6259/15202/3146/3514/23/21/6246）；`/chat-app.js` 为新构建（433344B，含图片查看器）；Mariposa 健康 200。
- 切换后按她要求补绑 DS 原文：00692（5 段）、00693（1 段）、00694（3 段）、00695（6 段）四条全部 `bound`——同时实证 `c7cd5910` 根因判断正确（提示词补字面 json 后 400 消失）。

先前生产基线（太平洋时间 2026-11-23 04:04 验收）。Host 和 Content 运行 `joint-20261123-e3f514b7f592`，源码 `e3f514b`，聊天库 v90，内容库 v9。Mariposa 运行 `joint-20261123-522dc24ac57e`，正式库 v43。

- 已上线四项 diff 审计修复，以及心跳首轮说话与抽盲盒的选择、聊天系统灰字、朋友圈卡面和动作明细、同条记忆只显示最新确认结果。Mariposa 同批保留原文列表的实时频道热修。
- 已核对三个进程及启动目标。Host live/ready、Content 认证读取、Mariposa health/首页及两套前端的 JS 和 CSS 均通过。Mariposa Qwen 就绪，回填 0 个事件、0 条原话。切换前五个数据库通过备份校验，目录 `~/Backups/est-mariposa-joint-20261122-011907`。活动窗口、冻结工具表、轨迹及消息、模型请求和后台派发数量与备份一致。

- **待办（2026-11-27 切生产后更新：`joint-20261127-5f92927a` 已上线，下方"本地验证，未上线"字样对各历史条目仅存档意义）**：
  1. ~~待切生产~~：已于 2026-11-27 06:30（太平洋）按"先 Content 后 Host"完成切换并验收；四条 DS 原文绑定遗留任务已补绑（00692/00693/00694/00695 均 bound）。远端同步基线仍为截至 `52897f0` 的脱敏推送，`125f858f` 起的本批新提交尚未推送远端（下次按 `git anon push origin` 流程处理）。
  2. **上线后实测**：在手机上试相册上传（原故障没能在桌面内核复现）；看约 1000 token 的图片识别效果，不够就调大 `apps/host/src/media/model-view.ts` 里的 `MODEL_IMAGE_MAX_PIXELS`；确认选了没发的附件不再出现在 Mariposa；核实心跳 2.1 在线上真实 Sol 凭据下的休息分类路由（动态跟随生效浮现 Sol 型号）与 `rest_intent_sol` 用量观测。
  3. **待裁定**：① 原审计 #10：要不要给 Mariposa 补一个带引用检查的安全回收/删除接口（两附件第一张落正、第二张失败时正式消息为零但 M 留对象，不能由 E 按共享哈希直接删）；② 心跳 2.1 两项默认口径：一般 `sleep` 的 `18:00` 傍晚默认分界（2.1 仅明文裁定凌晨 `02:00`），以及心跳手动关期间是否连带停止休息意图 Sol 分类调用。
  4. **待裁定（审计遗留）**：朋友圈连续五次投递失败后，是否允许按原事件重排；到期目标在候选补足后，是否给一次有界重试。
  5. **审计未覆盖**：拆星仪式各阶段、其他订正类别、通话动作等写分支仍未映射到朋友圈，要按实际回执逐项判定。
  6. **远端同步（已推且已合并 `main`）**：2026-11-25/26 已通过 `git anon push origin` 将截至 `52897f0`（含本次基线更新）脱敏快进至 `origin/unified-main-20261102`，并将 `unified-main-20261102` 合并入 `main` 后脱敏快进至 `origin/main`（原仓零重写；`git status` 显示 ahead/behind 为 `git-anon` 本地原哈希与远端脱敏哈希分离所致，后续推送继续走 `git anon push origin`）。
  7. **不要动的东西**：`README.md` 里有乔乔本人两行未提交改动；Mariposa 有五个未跟踪的备份脚本；仓库里有一份 2026-11-02 的他人 stash（`preserve daytime subset before unify`）。
- 2026-11-30（本地验证，未切生产）· `583542d1` 日记审计整改（库 v96），配套 Mariposa `d90acb3`（schema v48）：`diary_write`/`diary_delete` 纳入 `PROSE_FIELDS` 并扩展对象数组路径（`our_words[].text`）拦截 `\uXXXX` 防形近字；`diary_read` 默认只给新未读标题与写入日期（`author=jiaming`/`pinned=true` 给目录，移除 `excerpt` 与冗余元数据），`get` 聚焦正文/心情/我们的话并自动标记已读；开窗 pin 补齐自由心情；新增独立 `diary` 心跳源（与 `memory` 隔离、64 KB 上限、绑定不标已读）；日历注册 `diary` 来源并在月视图为许愿星/日记挂紧凑小图标；接通对称删除生命周期（自删直删、删对方需审批）及前端 IME/Enter 输入修正。Host `tsc --noEmit` 零错，11 个测试文件共 158/158（含 E+M+S 真实隔离联调）通过，132 项能力合同 SHA-256 前缀 `3455b299ed88448b` 一致。
- 2026-11-30 本地修复 `e4f11dd1` 配套 Mari `6eddff2`。宿主类型检查及 9 个定向测试文件共 142 项通过，121 项能力合同与 Mari 逐字节一致（SHA-256 前缀 `77778d6a1c76a263`）。[双作者日记](#双作者日记)
- 2026-11-30（本地验证，未上线）· `172697cf` 按用户确认的 390×844 实录校准四季导航猫。图标宽度、中心随画卷缩放与取景，手机春景保留树枝的上方构图，边缘入口保护可点击；夏季 universe 87%，其余 85%。已在八种浏览器视口对照图稿比例和点击范围，实测四次完整转场，主页集成四项通过。
- 2026-11-30（本地验证，未部署）· `4452871c` 接通[双作者日记与开窗携带](docs/contracts/diary.md)，配套 Mariposa `151b7aa` / 合同 `93ed6e9`（schema v47）：网页代表宿主用户写入，模型通过按需 `diary_read/write/pin` 读写 M 正本；双方可互 pin，共享 10 篇、其中宿主用户最多 5 篇，日记不进入召回或自动心跳选卡。长正文与同说话人多条/单条超长原话按真实游标完整续读，已建窗口冻结、失败准备重试重新读取 pin；两端编辑器保留未知保存的原键与草稿。分批定向单元 135/135、真实隔离 HTTP 集成 4/4、Host typecheck 通过；121 项能力合同同步检查通过，两仓 SHA-256 `654197092064b7fb…` 一致。本批未切生产、未推远端。
- 2026-11-30（已生产发布）· `7fe8c942` 四季主页定稿发布。以实际生产包隔离回归全部十二个入口、四季进出场、旧编辑参数和四项主页集成用例，线上四个运行文件及移除路径按清单验收。
- 2026-11-30（本地验证，待发布）· `dea8a028` 点小动物后，上一季导航猫在原位用 200 毫秒淡出；镜头抵达后，新一组与落地、揭幕或穿窗收尾同步淡入（260/650/350 毫秒）。慢图等齐后共同显现，减少动态效果时直接切换。按最新导出更新夏季 universe 坐标和 87% 大小，其余十一只沿用 85%。隔离浏览器逐帧实测四季、慢图、横竖屏、编辑器与导航，四项主页集成测试通过。
- 2026-11-30（本地验证，待发布）· `13259a38` 四季主页在换季和收尾动效结束、目标图标准备好后整组显示并开放点击。行走与翻滚共用已解码的动作图，慢加载时继续显示原姿势。手机模拟（390×844、CPU 4 倍限速、10 Mbps）四个完整转场均验证；独立预览春转夏点击处理约 146→7 毫秒。隔离基线上的慢图、横竖屏、减少动态效果和四项主页集成测试通过。
- 2026-11-30（已生产发布）· `cf0d37a5` 接通草稿手动放弃与到期回收的转写取消。上传被明确拒绝时可直接移除失败条目。聊天和相册的大图预览支持缩小、放大及适应窗口，使用浅色背景。Host 与网页类型检查、77 项定向测试、网页构建及桌面和手机尺寸 Chrome 验证通过。
- 2026-11-30（本地验证，待发布）· `f477d621` 四季主页按宿主用户导出的十二组坐标定稿，导航猫默认尺寸统一为 85%。旧草稿不会覆盖定稿，编辑器单只复位回到对应定稿位置与尺寸。隔离浏览器核过桌面和手机四季的位置、实际缩放与点击区，主页集成测试 4 项通过。
- 2026-11-30（上海，已随 26ceaea9 上线）· `69face8d` 修复生命周期专项审计的 E 侧缺陷（配套 Siren `0a53de4`）。草稿放弃改为只在库内成立：资产行与转写行在事务里删除，本地字节登记到 `media_discard_queue`（库 v95），由后台逐项重试——缺文件按已清理、同字节仍被其它资产需要则留文件、失败按 30s·2^min(n,5) 退避、互不阻塞、重启续跑。此前文件删除与删行同在一个事务里：一份草稿删不掉就回滚并中止整轮过期清理，静态 SVG 的 PNG 视图删不掉时原件文件已没了而行被恢复。媒体维护循环拆成过期清理 / 丢弃队列 / M 落正 / 缓存逐出四步各自隔离，并记录待办数、最老待办年龄与按 errno 的失败计数。移除语音草稿会中止它在途的 ASR 请求，客户端在 `/transcribe` 期间断开同样中止：派发前取消落可重试的 failed，派发后按远端未知收口、不自动重放，迟到结果写回检查不变。前端以服务端确认作为移除完成的依据，请求未被接收时标签保留为“移除未确认，点 × 重试”且不随消息发出。重建 `apps/web/dist/`。验证：Host/Web `tsc --noEmit` 0 错误；新增单元测试 SU-8/9/10、转写取消 2 项、前端 5 项与真实 Host 集成 3 项（真实目录权限、真实套接字断开、真实 Host 重启），在改动前的源码导出上全部失败；全量 288/290，失败的 `envelope-golden-baseline`（R09-E）与 `tool-initial-visible`（用例 3）在纯 `3d0424d1` 导出上同样失败，与本批无关。上述为开发阶段验证记录。
- 2026-11-30（上海，已随 26ceaea9 上线）· `16c4cd29` 补上普通聊天里 noop 轮的思考链入口。复盘：她 11-30 21:06 报"前端今天看还是没有显示"。用线上正在提供的页面文件（`hotfix-20261129-9cffbec7`，已含 `bcea4d83`）配合成数据在真实浏览器复现——心跳回复与安静结束的心跳都有思考开关且可展开；但普通聊天轮也会以 `background_complete` 的 noop 收尾（模型读完她的话决定不回，等待占位随即消失，他这一侧不留任何行），这一类没有可挂思考的地方。此前把"noop"只理解成心跳的"本轮未抽卡"，漏了这一类。生产库全部历史里"已完成但零发言"的普通聊天轮共 12 轮，全部是 noop（最近一次为 11-30 20:59），其中 3 轮存有 summary 思考块；20:59 那轮模型思考 token 为 0、如实记 no_block。改动：`chat-client.ts` 在"她的事件已完结、该轮没有任何助手消息"的消息后补一条占位行（沿用 `reply_status.state` 与本轮消息推断，不新增接口；日期视图只装一天、跨零点的回复与沉默分不清，故不补），`turn.completed` 到达时它顶替等待占位；`App.tsx` 占位行只渲染思考开关与灰字"这次没有回复"，无气泡正文与操作按钮，多选模式下不显示；重建 `apps/web/dist/`（网页 JS 标识 `ff059f1c1068`）。验证：Host/Web `tsc --noEmit` 0 错误；`react-chat-client` 36/36（新增历史加载与实时结束两条，在旧 `chat-client.ts` 上确认失败）；真实浏览器配合同一组合成数据，占位行出现在她那条消息之后、日期分隔不重复，点开读到该轮思考；全量 287/289，失败的 `envelope-golden-baseline`（R09-E）与 `tool-initial-visible`（用例 3）在纯 `0267946a` 导出上同样失败，与本批无关；上述为开发阶段验证记录。另：`bcea4d83` 已随 `hotfix-20261129-9cffbec7` 于 11-29 23:08 PST 上线，上文该热修条目未提。
- 2026-11-30（上海，est 与许愿星已配套上线）· `0d454263` 修正已发语音台词的模型投影与历史气泡显示，在“更多 → 默认声音”和 `voice_design(set_default)` 接通 Siren `2d8d4e0` 的档案选择，并补充 recall 关键词用法。`b966cc07` 配套许愿星 `75c60d4` / `633b667` 接通每次五条未读、稳定重试和历史回执补账。该提交的网页 JS 标识 `9b4798407781`。
- 2026-11-30（上海，已上线，以下为当时构建）· `e34d279f` 配套 Siren `f7219c8`、oído `cf9eb63`。主动静音提交已说内容，明确说“等我”保留回合；解除静音后的首帧重新报起声。通话转写来源标签与时长分开投影，网页构建标识为 `a62dc95adaff`。
- 2026-11-29（本地验证，未上线）· `bcea4d83` 补齐心跳思考链的前端渲染，并让安静结束的心跳（noop）也能看到思考链。复盘：`87197160`（11-27 裁定）只补了后端入库，当时记为"前端与路由零改动"；但前端自 `8d343b53`（11-21）起把心跳轮整体排除在思考链管线之外——`render()` 不给心跳消息挂 turnDetails、`visibleTurn()` 对心跳轮恒假（`loadTurnDetails`/`refreshReasoning` 因此从不请求）、`AssistantReply` 用 `!first.heartbeat` 隐藏思考开关。自 `joint-20261123` 起每个上线包都带这道门，所以心跳思考链从未端到端渲染过，并非新回归；后端入库自 11-27 上线起正常（生产库 11-27 切换后 6 个心跳轮都有 `reasoning_blocks` 记录：5 轮 summary 块、1 轮如实记 no_block）。改动：`chat-client.ts` 心跳轮与其他轮同样承载思考/工具步骤，`visibleTurn` 不再排除心跳轮；`App.tsx` 心跳回复显示思考开关，安静结束的心跳（`background_complete` noop，零发言，"本轮未抽卡"提示本就不显示为聊天行）没有回复行可挂，思考开关落在唤醒提示下，沿用既有 `GET /turns/{id}/reasoning` 按需拉取；重建 `apps/web/dist/`。验证：Host/Web `tsc --noEmit` 0 错误；`react-chat-client` 32/32（原"心跳无思考步骤、不请求 reasoning"契约按 11-27 裁定改写并补 noop 用例，两条在旧 `chat-client.ts` 上确认失败）；真实浏览器配合成数据桩对照新旧 bundle——旧包心跳回复与 noop 均无思考开关，新包心跳回复展开出两段思考与 `heartbeat_draw` 步骤、noop 唤醒提示下展开出思考与 `background_complete` 步骤、普通系统灰字无开关；隔离全量 288/289 个测试文件，唯一失败 `tests/unit/glm-p2-observations.test.ts`（通话轮精简来源标记 B4）经纯 HEAD 导出二分确认为 `e5c0ed4a`（C07）引入、与本批无关，`dbefd36f` 处通过；未切生产、未推远端。
- 2026-11-29（隔离验证通过，待切生产）· `222a9bc9` 通过 Antinomy Streamable HTTP MCP 接入共读，工具地图按需提供查书、读页、阅读进度、批注与划线讨论共 10 项能力，固定使用char.api，宿主代填写入幂等键。类型检查、6 个定向测试文件和真实 Antinomy 源码副本的 10 项调用通过。启用时配置 `integrations.antinomy` 并向 Host 注入 Antinomy 的 `api` 身份凭据。
- 2026-11-29（本地验证，未上线）· `e5c0ed4a` 完成第三轮联合复审全部 E 侧缺陷修复并重建 `apps/web/dist/`（C04/C05/C07/C11/C13/C14，配套 Siren `174a659`、oído `5c5ab4c`）：`/v1/chat/stream` 在幂等接纳同步边界建立会话级顺序屏障（原声取回保持并行，落库 `messages.sequence` 与入模型队列严格 A→B，C04）；`CallClient` 协商 `floor_mode=duck` 时起声即执行低延迟可逆近端声学降音且不暂停游标（C05）；`OnsetDetector`/`CallClient` 在 `input_committed` 晚到交叉窗内保留短句起点立即续开新回合（C11）；`model-input.ts`/`TurnSupervisor` 将固定 `oido_analyze` 说明收至首轮边界、移除通话正常轮重复尾注并按 S 透传降级原因或中性「未获完整终稿」展示（C07）；`CallEnvironmentStore` 按项展示跨窗沿用短事件的真实 `analysis_id` 与播放污染标记（C13）；通话终态回调与 `endCallConfirmed` 及时释放 `callRuleDelivered` 规则键（C14）。验证：Host/Web `tsc --noEmit` 0 错误、`npm run build:web` 通过、隔离串行 24 文件 138/138 语音通话单测通过（配套 Siren 21 文件 166/166、oído 136/136 全通过）；未切生产、未改线上 `.env`、未推远端。
- 2026-11-28（本地验证，未上线）· `8c20387b` 完成 2026-11-28 独立三仓联合复审全部 E 侧缺陷（D02/D04/D09/D10/D11/D13/D15/D19，配套 Siren `9617a5d`、oído `c40e3dc`）：`TurnSupervisor` 新增 `stop(turnId, { reason: 'call_hard_hangup' })` 与 `cancelCallTurns(callId)`，新增 `POST /v1/chat/stream/cancel` 并接入 `DELETE /api/v1/calls/:id`、`call-events(ended)` 及断连兜底，使权威通话硬挂断定向中止已派发的运行中模型与排队机会（普通聊天仍保留 `GENERATION_IN_FLIGHT` 且不动其他会话）；`turnNotes` 支持派发前懒求值，确保环境观察 TTL/挂断状态在组装提示词当下重验；`CallClient` 接入 `server_floor_control` 与 `floor(pause|resume)` 且真实上报 `playing`/`idle` 转换；`playback-processor.js` 修复 24kHz→44.1/48/96kHz 跨块插值消除非有限样本；`uplink-processor.js` 与 `CallCapture`/`CallClient` 落实静音停重采样与 `addWorkletModule` 期间挂断即释放麦克风轨；新增统一 `AudioOccupancy` 贯通通话/语音条/试听；修复 `CallBubble` 误判挂断拖动及 `useCallSession` 挂断+卸载重复 `DELETE`；重建 `apps/web/dist/`。验证：`npm run build:web`、`npm run typecheck` 0 错误、隔离全量 **285/285 个测试文件通过（0 失败）**；未切生产，真机声学与真人声纹尚未验证。
- 2026-11-28 · `8be69746` 修复 Claude SDK 本机复检与聊天阻断提示。30 天策略下，宿主提前 7 天复检，五项全部通过才登记新证据。线上聊天已于 01:58 PST 经本机复检恢复，自动复检及提示修复待部署。
- 2026-11-27（本地验证，未上线）· `55dafa34` 四季主页恢复 v1 WebP 场景及水彩猫动画、全屏透明草地导航，删除 v2 纯路径素材及路由。打开 `?adjust=cats&preview=phone` 可单独拖动十二只猫并调整 50%–200% 大小，每只按季节可用区域保存到此浏览器并可导出。实测触摸、保存重开、普通导航、四季转场和十二入口，四项主页集成测试通过；手机 10 Mbps 限速三轮首屏图片 0.82 MB，全景就绪中位 0.94 秒，重复进入 0.29 秒。
- 2026-11-27（本地验证，未上线）· `4590096b` 落实裁定 1/2（配套 Siren `4560504` 与 oído `dc3d4cb`）：新增char按需工具 `voice_design`（`list`/`design`/`preview`/`rebuild`，走 `estómago → Siren → Breeze TTS 2` 唯一正本链；`design`/`preview` 默认将试听 WAV 经 `media.saveBuffer` + `publishAssistantMessage` 直接发到当前聊天给乔乔听，按 `turnId + toolCallId` 幂等）；新增 owner 面代理路由 `GET /api/v1/voice/profiles`、`POST /api/v1/voice/profiles/design`、`POST /api/v1/voice/profiles/:id/rebuild`、`POST /api/v1/voice/profiles/:id/preview`（Siren 内部凭据不进前端）；同步重建 `tool-catalog-baseline.json`（按需工具 40→41、总目录 57→58，信封 golden 零漂移）；`CallEnvironmentStore` 补齐旁人说话（`nearby_speech`→“旁边有人在说话”）与猫叫/狗叫/交通/雨声/音乐/笑声/咳嗽/键盘/敲门声中文描述。验证：`npm run typecheck` 0 错误、隔离全量 284/284 测试文件通过（首轮 283/284 + 修正 `frozen-tool-package.test.ts` 工具数 57→58/40→41 后复跑 6 个关联套件全绿）；未切生产。
- 2026-11-27（本地验证，未上线）· `83a34b59` 补齐 GLM 通话前端与适配层架构审计 P0/P1 缺口并重编 `apps/web/dist`（配套 Siren `e3d0b4e`）：修复 `CallBubble` 展开按钮 `stopPropagation` 导致主体不可拖动的 bug（仅挂断按钮禁拖）；修复播放队列短暂为空时她起声不暂停导致新到达 PCM 抢播；`call-protocol`/`CallPlayer` 完整校验 `segment_end` 的 `completeness`/`total_samples`/`attempt_id`（截断与尾部丢包报 `playback_failed`，绝不冒充 `drained`）；替换 attempt 立即摘除旧 attempt 且新增失败/舍弃墓碑防残帧复活与刷屏；`openMedia` 对非手势 `AudioContext.resume` 做 250ms 有界尝试并支持解锁后补发 `media_ready(ready)`；补全 `output_end(partial_failed)` 提示与 `CallPanel` 常驻退化模式说明；修复 `useCallSession` 900ms 退场期拨号接通竞态与已接听孤儿通话清理；静音清空 `OnsetDetector` 未确认候选；修复断粮期误报 `output_blocked` 与重复 `progress`；`SirenAdapter` 新增 `/v1/voice-profiles*` 与 `expression` 透传映射。类型检查（Host + Web 0 错误）、前端构建与 60/60 通话/语音单测通过；未切生产。
- 2026-11-27（本地验证，未上线）· `da513146` 宿主接入通话环境观察内存快照（语音升级 P6，配套 Siren `265b43e` 与 oído `9c6b220`）：新增 `CallEnvironmentStore`（纯内存按 `call_id` 存快照，TTL 过期失效，不新建数据库、不触发模型回合）；`POST /v1/call-events` 接收 `environment_observation` 并在 `ended` 与 `DELETE /api/v1/calls/:id` 硬挂断时立刻清空；`/v1/chat/stream` 将有效环境观察与 `playback_report` 一并经 `supervisor.noteTurn` 注入下一轮上下文。类型检查（0 错误）与全量隔离测试 282/282 文件通过；未切生产（需三仓按 oído → estómago → Siren 顺序配套切换）。
- 2026-11-27（本地验证，未上线）· `35357b9c` 宿主迁入 Siren 协议 v3（语音升级 P5，配套 Siren `ce024d0`–`b041670` 与前端 `6528af5e`）：新增 `POST /v1/call-events`（接通/拒接/未接/取消/结束投影与幂等程序事实调度，终态优先、拒接与挂断给可选聊天回应机会、模型自挂不触发循环）与 `/v1/call-events/opportunities/:id/cancel`；`/v1/chat/stream` 支持程序触发话轮（`call_opening`/`proactive_opportunity`，空 text、首行 `admitted`、`playback_report` 已生成 vs 已听到事实、取消/失效按 `done` 收口）；`DELETE /api/v1/calls/:id` 改调 Siren 硬挂断；建呼传入身份姓名热词；聊天库新增 v94（`voice_call_opportunities`）；`VoiceService` 接受 `contract_version` `1.2.0`；退役旧 `server/routes/voice-call.ts`、`integrations/siren/missed-calls.ts` 与 `pending_program_facts` 消费分支。类型检查与全量 282/282 测试文件通过；未切生产。
- 2026-11-27（本地验证，未上线）· `6528af5e` 通话客户端迁到 Siren WS 协议 v3（语音升级，配套 Siren `ce024d0`–`b041670`）：通话期间持续收音，交棒由服务端唯一控制器判定（前端不再按静音计时发送，也不再在她开口时取消旧回复）；她起声只暂停播放并冻结游标，回合收口后从原位置续播，新回复排在旧内容之后；单播放器改为 AudioWorklet（24k 回复原样输出，缺包按已收到的有效前缀收口并如实报失败，不补静音）；播放回执按采样帧，最后一个采样被渲染完才算播完；用户挂断改为硬终结（本地立即停，再通知服务端）；通话气泡可用手指/鼠标拖到可见范围内任意位置、不吸附边缘（位置是本机展示偏好），气泡与主面板共用同一个挂断动作。按职责拆成 call-capture / call-vad / call-player / call-protocol / call-status / useCallSession / CallBubble，不再堆在 call-client。类型检查、前端构建与 38 项通话单测通过（真实 AudioWorklet 处理器在 Node 里运行）。**宿主侧（call-events 入口、开场话轮、硬挂断）下一批才接，此刻通话仍不可用，不得单独切生产**；真机与真实 ASR/TTS 未验证；未切生产。
- 2026-11-27（本地审计通过，**待切生产**）· 日历统一映射三仓最终配对基线收口：E `c30c584a`（叠加 `1c3f2c6c`/`c3f47a77`/`61fa2e91`/`3267711e`）、M `155a533` / 合同 `1ab6144`（schema v46，115 项能力 SHA-256 `343bf9b8...` 与 E 逐字节一致）、S `19cdf63`。独立架构审查与回归验证 PASS（`npm run typecheck`、28/28 日历/跨仓/契约/golden 测试、254/254 tool/hold/memory/mariposa/audit 运行时单测及 CLI 软链/`--json-out` 护栏全通过）。当前生产仍维持 `joint-20261127-5f92927a`（聊天中暂不切服）；后续切生产按顺序执行三库备份 → 隔离副本 `backfill-origin-trigger.ts --dry-run` 核对覆盖报告 → 三仓切服与按需 `--apply`。
- 2026-11-27（隔离验证，未部署）· `c30c584a` 重构日历历史来源回填。旧 `tool_invoke` 与直接调用共用业务参数解包；自动建计划由 M 领域回执、指纹、创建时间及有效关联或正式纠错记录共同核实。第四轮七组历史库副本重跑通过，错配保留 `unknown`，dry-run 与重复 apply 文件哈希一致。新增真实 E/M 创建与纠错集成用例。
- 2026-11-27（本地验证，未上线）· `1c3f2c6c`（叠加 `c3f47a77`/`61fa2e91`/`3267711e`，配套 M `155a533`/`1ab6144`、S `19cdf63`）完成三轮独立复审剩余 P0 与两项 P1 闭环：`scripts/backfill-origin-trigger.ts` 沿 `window_trajectories.messages_json` 与 `provider_requests.payload_json`/`payload_wire_json` 按 `(window_id/turn_id, tool_call_id)` 复原旧 `args_json=NULL` 的 `memory_hold` 原始参数，按 M 领域指纹（`hold_domain_payload` + canonical SHA-256，与真实 Python 逐字节互证）交叉核对 `idempotency_records(op:<operation_id>)`、同事务 `created_at` 与 `plan_memory_links`，使聊天自动新建 Plan 唯一命中 `chat` 而关联旧 Plan/指纹不符仍保留 `unknown`；S 会话拆星对齐真实幂等端点 `sessions.take_next`，并支持把 E 发出的 `ws:<turn_id>:<request_id>:ro` 与 `turns`/`provider_requests` 唯一交叉核对；`calendar.js` 留存标记对齐 M 正本 `owner` 与 `revoked_at`，已撤销标记明确展示作者与撤销状态且不误显“留存”。类型检查、语法检查、26 项定向/跨仓/黄金测试及真实 M+S+E 三仓 Python/Node CLI 端到端演练全部通过；未切生产。
- 2026-11-27（本地验证，未上线）· `9114814f` 恢复四季原画全屏构图和草地上的透明猫猫导航。四季按原画分区描摹，33 份场景、角色及猫猫动静图均为独立 SVG 路径。隔离 Chrome 核对十二入口、四季转场与透明布局，主页集成 5 项通过。在 390×844、10 Mbps、75 ms 延迟和 4 倍 CPU 限速下，春季首屏图片传输 1.12 MB，三轮画面就绪中位 1.52 秒，再次进入约 0.38 秒。
- 2026-11-27（本地验证，未上线）· `23cf735f` 四季主页接入水彩猫导航，桌面十二只一排、手机每季三只，换季期间仍可点击，engine 预留后台入口。全景和角色改用 WebP，按需加载并缓存。隔离 Chrome 手机春季冷启动三轮中位数（10 Mbps、75 ms 延迟、4 倍 CPU 限速），首屏图片 8.69→0.82 MB，全景就绪 7.21→0.94 秒；同一浏览器再次进入约 0.28 秒。十二入口、四季转场、减少动态效果、七项定向测试通过。
- 2026-11-27（本地验证，未上线）· `c3f47a77`（叠加 `61fa2e91`/`3267711e`，配套 M `155a533`/`1ab6144`、S `19cdf63`）完成二轮独立复审全部 P0/P1 与残项闭环：`scripts/backfill-origin-trigger.ts` 严格按创建证据核对（Plan 仅认 `plan_versions.version_no=1` 创建者、`memory.hold` 关联 `plan_ids` 需同事务自动建计划证据、`heartbeat_actions` 按动作种类严格区分创建与修订且纳入 `star_accept`、S `idempotency_keys` 精确匹配 `stars.create`/`sessions.take`）；`SourceBindingService` 预查仅按正式事件原文跳过，提交 `source.binding.bind` 携带全量已有 `binding_id` 快照以支持旧引语绑定桶补齐正式原文；`calendar.js` 按 M 真实 DTO 完整渲染 `keeps` 对象、跨页分片数组（含长心情分片）与 `EVENT_SOURCE_UNBOUND` 哨兵、保留小数秒 DDL、并在日记加载下一页失败时恢复可重试按钮；`POST /calendar/plans/:id/update` 透传 `date_end` 别名；`special_dates` 透传 `cursor`/`limit`/`origin_group` 至 S 端点；同步 M 115 项合同（SHA-256 `343bf9b8...`）。类型检查、语法检查与全量 277/277 测试文件（含新增 P0 四反例与 P1-1 旧引语提交回归）通过；未切生产。
- 2026-11-27（本地验证，未上线）· `61fa2e91`（叠加 `3267711e`，配套 M `cd0b7ac`/`4d4ab09`、S `53b57f5`）完成独立复审全部 P0/P1/P2 修复：`calendar.js` 计划 DDL 编辑器保留精确时刻且未改值零请求、完整桶合并多页全部原文/关系/留存/分类心情不截断、日列表/待核实组/日记本均支持续页与失败重试、日记切换作者以代次防串、按注册表动态拉取新增来源、展示混合来源星全部发生项并在跨页切回刷新；`special_dates` 适配分页与 `unverified` 空集；`POST /calendar/plans/:id/update` 显式拒绝 `due_at: null`；`SourceBindingService` 仅按正式事件原文预查；`Wishstar` 配置拒绝角色变量碰撞并经 `/api/auth/me` 核验宿主用户身份；新增跨仓历史来源只读盘点与精确回填工具 `scripts/backfill-origin-trigger.ts`；补齐 `memory_hold` 常驻指引与 `PLAN_NOT_FOUND` 修复提示并更新会话 golden、同步 M 115 项合同（SHA-256 `c95714cf...`）。类型检查与全量 277/277 测试文件（含新增 `calendar-audit-remediation.test.ts` 与三进程真实联调 `calendar-cross-repo.test.ts`）通过；未切生产。
- 2026-11-27（本地验证，未上线）· `3267711e` 落盘《日历统一映射、Mariposa 计划与日记接口、许愿星日期投影》裁定（`docs/specs/CALENDAR_UNIFIED_MAPPING_20261127.md`）并完成 E/M/S 三仓联调升级（配套 M `5a09064`、S `c028a1f`）：退役并删除日历旧 `chat`/`reminders`/`future_notes`/`creations` 聚合分支及多处硬编码来源表，改为可扩展 `CalendarSourceRegistry`（固定顺序 `special_dates`/`memory`/`plans`/`stars`，退出来源统一 400 `SOURCE_NOT_IN_CALENDAR`）；补齐可信 `X-Estomago-Origin-Trigger` 透传与 `memory_hold.plan_due_at` 接线，同步 M 115 项能力合同与三份 golden；Wishstar 日历只读投影严格使用 `WISHSTAR_QIAOSHENG_TOKEN`（永不回退 jiaming），日历页接通四类卡片、可折叠历史来源待核实、完整桶+DS 一键匹配、计划完成/取消/改 DDL、星显式点击详情与匿名占位、纪念日直达交换及最小日记本页签。类型检查、全量 276 套件（含三进程真实隔离联调 `calendar-cross-repo.test.ts`）通过；未切生产。
- 2026-11-27（本地验证，未上线）· `b60bf7ce` 四季主页移除春夏水印及其热点、开关、编辑器和 PNG。隔离 Chrome 在手机和桌面尺寸下首屏图片由 8 张（10.87 MB）降至 6 张（8.69 MB），旧版主页素材无请求；春季日历、夏季相册、动物位置编辑和冬转春已实测，4 项主页集成测试通过。
- 2026-11-27（切生产后运维，已生效）· heartbeat_memory 每日记卡（`bgt_heartbeat_daily_memory`，11-22 随 `76c81175` 上线、此前从未成功过）00:00 连续 BUDGET_ESTIMATE_UNAVAILABLE 的堵点核实为 `runtime_settings` 缺 `background_tool_prices.heartbeat_memory_select`（每调用预留上限，微美元整数）——修正早前"or_model_price 所致"的归因（那是模型信封预留的另一张价目表）；按她裁定补 **5,000,000 微美元（$5）/次**，任务已就绪，今晚 00:00 起恢复，应产出首张每日记忆卡（选择调用走 Sol 独立 key，不经 OR）。同日永久裁定：**OR API key 用途仅限和她聊天**（chat/心跳保温/主动说话），其他用途永远自配钥匙；全库审计：OR key 唯一读取点 `runner-openrouter.ts openRouterSelection`，usage_observations 中 OR 模型历史用途仅 chat(6170)/cache_keepalive(15)/proactive_turn(40)，Sol/DS 绑定/imagegen/内容/媒体各有独立 key，无违规；裁定已写入读取点与配置定义注释。`or_model_price` 行仍缺（模型信封预留路径用，当前无在跑消费者），需要时另补。
- 2026-11-27（本地验证，未上线）· `7e20fe9d` 晚间复盘：对char说的晚安/催他去睡不构成她的休息（19:06 吵架收尾「我说的是不谈恋爱，不是谈话。算了和你讲不明白，早点睡吧，晚安」被（旧口径）Sol 判 rest+sleep 采纳，心跳停到次日 08:00；她其后持续在聊，夜间 <4h 补话按裁定无法解除）。三层统一：Sol 提示词 not_rest 补方向判据（祈使/叮嘱默认对他说，第一人称宣告才算她要睡）；本地 ADDRESSED_FAREWELL 屏蔽第二人称/吧字祈使睡眠句、消息含此类句时孤立"晚安"子句一并按告别处理（"我睡了，你早点睡吧，晚安"仍正常休息）；采纳链 rest+sleep 与本地否决冲突时按 uncertain 兜底不进休息，usage 观测标注 direction_veto 供审计。验收新增：今晚真实路径回放（Sol 故意误判 rest 仍不关心跳、末句+50 分钟照发）与第一人称反例；既有 275 套件全绿。生产仍运行 `joint-20261125b-52897f0`（含此前的午睡口径修复均未上线），今晚误判直接原因即旧提示词+旧采纳逻辑在线上。
- 2026-11-27（本地验证，未上线）· `c7cd5910` DS 原文绑定 400 修复：source_bind_jobs 自 11-23 起全部「DS 判断失败：HTTP 400」（最后成功 11-21；期间配置/请求代码零变更、跨 joint-20261123 与 joint-20261125b 两版持续复现；请求带 response_format=json_object 而 DS 合同要求提示词出现字面 "json"，旧提示词只写返回 {...}——判定 DS 侧对 json_object 字面要求转为严格执行）。判断提示词补「结论以 json 格式返回」；GlmChatAdapter 全部非 2xx 带回服务商 error.message（有界 160 字、压平换行）落 source_bind_jobs.detail 供复盘；遗留 failed 记忆 00692–00695 上线后按日历「DS 重算」重跑。验收：提示词含字面 json 与 400 错误体带回断言、全量 275/275。根因推断未经线上验证（无授权不发真实付费请求），错误体带回后下一批次可实证。
- 2026-11-27（本地验证，未上线）· `54c86504` 相册（重要照片/表情）接入同一套微信式查看保存：条目缩略图原为 `<a target=_blank>` 打开缩略 model 视图（`?view=image` 降采样、新标签页），既无应用内放大也无原图保存。聊天页内联查看器抽成共享 `ImageViewer.tsx`（行为不变），相册缩略图改为点开按钮——原图 `/content` 全屏查看、保存按钮（char收藏命名 `char的画-*` 或 `estomago-*`）/长按兜底、Esc/空白关闭，与聊天图片一致；列表小图仍用降采样视图。前端已重建 `apps/web/dist/`；类型检查与全量 275 个测试文件通过；未切生产，手机保存路径与 `0f8c2538` 同批待上线实测。
- 2026-11-27（本地验证，未上线）· `0f8c2538` 聊天图片（含他画的画）微信式查看与保存：图片缩略图原为纯展示、无点击目标——点不开大图也存不下来（11-26 他报的"图片点不开"）。缩略图改为可点按钮，点开全屏查看器（暗色浮层、点空白关闭、Esc 关闭、点图片本体不关闭）；查看器带保存按钮——同源 fetch 原图字节→blob→download（资产 content 路由 Cookie 鉴权、inline+nosniff），他的图命名为 `char的画-<时间戳>.<ext>`，下载被拦时兜底新开原图页；移动端长按全屏原图可直接保存（SVG/HTML 作品维持沙箱+attachment 不受影响）。前端已重建 `apps/web/dist/`；类型检查、React 单测 44 项与全量 275 个测试文件通过；真实手机保存路径待上线实测（iOS 长按"添加到照片"/下载进文件）。
- 2026-11-27（本地验证，未上线）· `87197160` 后台（心跳/预约唤醒）轮思考链接 11-27 裁定入库：`runBackgroundTurn` 的最小事件挂钩原只记 usage，thinking 事件被丢弃——心跳轮 `reasoning_blocks` 零行（usage 观测里实际有 thinking tokens），前端 `GET /turns/{id}/reasoning` 拿空列表无法渲染思考链。挂钩补齐与 `handleEvent` 同口径的 reasoning 记账（startBlock/appendDelta/markStreamBlockComplete/reconcileCompleteMessage、redacted、子代理过滤），只持久化不向前台发流（心跳时她不在台前，历史拉取即可）；循环后收口：中断/失败关闭流中块、零块如实记 no_block 快照；generation 围栏恒 0（后台每 run 新建 turn）。验收新增 SDK 车道两条：带思考块的心跳落完整 summary 块、无思考块的心跳如实记 no_block；前端与路由零改动。类型检查与全量 275 个测试文件通过；未切生产。
- 2026-11-27（本地验证，未上线）· `125f858f` 按 11-27 裁定修正心跳暂停范围：白天已恢复聊天后的短暂打盹/午睡/等我回来不再暂停心跳（复盘 11-27 07:39"睡一会会"被旧口径判为 nap_or_wait 休息、08:29:24 应派发的心跳被拦、1h 缓存差 4 分钟过期）。Sol 休息提示词、本地短语规则（CLEAR_NAP_WAIT 快路径、detectRestIntent 去掉小睡映射并加共享字面屏蔽）与采纳链（applySolRestResult 把旧口径 rest+nap_or_wait 按未休息处理）三处统一；只有正式睡眠暂停，夜间 <4h 补话仍保持夜休；RESUME_PHRASE 补"醒来"。验收新增三条：今日真实路径重放（夜休→07:08 醒来提前恢复→07:39 打盹→08:29 心跳照发）、通宵后正式睡反例（仍暂停零心跳）、旧口径 Sol 结果防回退。既有验收按新口径更新（B4/F/#5b/#6b/#6c/M3 的休息建立语句改正式睡眠、#6b 断言不进休息）。类型检查与全量 275 个测试文件通过；未切生产。另：`runtime_settings` 缺 `or_model_price` 行导致 11-27 00:00 heartbeat_memory 每日任务 BUDGET_ESTIMATE_UNAVAILABLE（0 请求即败），待运维补价格行。
- 2026-11-26（本地验证，未上线）· `18b33e3a` 按 11-26 裁定（修正 A2）给模型回执瘦身：recall 候选正文前置（正文/摘录/证据文本只出现一次），evidence_kind/field/structured_value 等对账包装与重复 content_version 不再进入模型上下文，原话/转述/未核实区别以 kind+speaker+标记保留，memory_id/version/memory_ref/resource_ref/next/already_in_window 短回执等操作句柄全部保留；非 FOUND 状态按 M 侧真实分支语义改为人话 note（AMBIGUOUS=多条候选已交付）；wishstar 通知去掉 is_read/id/type 与 null 字段；window-coverage 定位扫描同步认候选级 quotes 防重复投递；memory_recall 说明 +116B 并同步重建目录/信封 golden、平移两处标定 soft_limit_tokens（+60 token）。真实生产载荷回放：recall 回执为原 63.7%–74.2%（合计 71.1%），wishstar 通知批次 63.0%；官端无直连 MCP 出口（estómago→M 走 REST），未发现结构性重复投递路径。类型检查与全量 275 个测试文件通过；未切生产。
- 2026-11-26（用户授权远端脱敏同步并合入 `main`）· 沿既有 `git-anon` 导出将 `unified-main-20261102`（截至 `52897f0` 及本条基线更新）脱敏快进推送至 `origin/unified-main-20261102`，并按最新内容将 `unified-main-20261102` 合并入 `main`（覆盖旧 `f01e9a33` 的 3 份过时测试/夹具冲突）后脱敏快进推送至 `origin/main`；一次性副本重写后全量扫描通过并已销毁，原仓全程零重写，未切生产。
- 2026-11-23（太平洋时间 20:37，生产数据操作，乔乔授权）· 删除三份“选了没发”的上传：estómago 侧经 Host 正式删除接口标为 missing；Mariposa 侧在服务运行中用一个事务删除三条 `media_objects` 记录、写入三条 `media.deleted` 审计并删除三个对象文件。备份在 `~/Backups/orphan-uploads-20261123/`。事后 Mariposa 206 条记录对应 206 个文件，完整性检查通过，Host live 与 Mariposa health 均为 200。线上版本未变。
- 2026-11-25（本地验证，**审计完成**，未上线）· `62160e1`（整批 `b758de5` → `668a8a9` → `62160e1`，Host schema `v93`）心跳 2.1 审计收口与最新缓存裁定：Sol 休息分类在发起前建立稳定本地请求身份，连接中断与超时同样落 `usage_observations` 未知观测（零重发、不存原文）；`satisfied_by_request` 缓存顺延改为逐笔证明同型号／同传输／受保护主聊天前缀规模与显式 1h 覆盖（证据不足时沿原 2.1 不顺延）；同步加固旧排队消息编辑隔离与晚间当条休息编辑撤销。类型检查、`git diff --check`、全量 274 文件（含专项 19/19 与补跑 3/3，合计 1741 项）通过；未切生产。
- 2026-11-25（本地验证，未上线）· `668a8a9` 修复 `c0422cd` 独立复审全部 7 项问题（Host schema v93）：提前恢复豁免限定于已进入的夜间静默期且新正常夜休原子恢复当日 08:00；手动关→开事务抑制停用期已过期机会不补发且不伪造末句；目标计算与领取共用 `anchorKey` 解决穿插安静自主预约后的卡死；次日 08:00 晨间机会始终从第 1 次起算；补齐消息修订失效与 `keepwarm_control_revision` 独立控制栅栏；长消息保留尾句、扩充短口语入口、缺 Sol 保守同 503 并严审 `rest+null`；休息 Sol 动态跟随生效浮现型号并将 token 观测记入 `usage_observations`（`purpose='rest_intent_sol'`，费用未知）。前后端类型检查、`git diff --check`、全量 274 个测试文件（1738 项，0 失败 0 跳过）通过；未切生产，18:00 傍晚分界默认待确认。
- 2026-11-25（本地验证，未上线）· `b758de5` 按执行稿 v2.1 统一心跳规则（Host schema v92）：分离用户出现、真实发言 50 分钟锚点与连续三次无人出现计数；落地 02:00 正常夜休／通宵补觉分界、夜间 4 小时精准提前恢复与次晨 08:00 条件兜底；接入与记忆浮现解耦的 Sol 休息意图判定及版本栅栏；前端收口为单开关与服务端同源状态；同步完成收尾复审 R1–R6（含 413 `payload_too_large` 解锁改稿）及 T1（`?staged=1` 正式资产保护）。类型检查、前端构建、全量 274 个测试文件（1730 项）通过；#10 多附件部分落正回收仍待 E/M 跨仓裁定，未切生产。
- 2026-11-24（本地验证，未上线）· `fff9917` 聊天附件的上传回执丢失时沿原键核对，同次发送重试共用一次正本上传，明确未发出后允许更换附件。定向 7 文件、83 项通过。现场与隔离证据见 [验收报告](docs/reports/HEARTBEAT_MORNING_AND_AUDIT_FIX_20261124/RESULT.md#单张聊天照片重复上传复查)。
- 2026-11-24（本地验证，未上线）· `da165dd` 完成上海 08:00 晨间唤醒顺延、抽卡常用入口和揭牌后对话记录，并修复存档与相册回执。全量 273 个测试文件、1719 项通过。新投影先切 Content 再切 Host。多附件部分落正后的安全回收待跨仓裁定。详见 [验收报告](docs/reports/HEARTBEAT_MORNING_AND_AUDIT_FIX_20261124/RESULT.md)。
- 2026-11-23（本地验证，未上线）· `9403224` 聊天输入框和帖子草稿里选中的附件改为暂存：只存 estómago，发送或保存时先落正 Mariposa 再发布，Mariposa 拿不下就不发布；移除即删，超过一天无引用的暂存由后台清理。未发送的附件不再进入 Mariposa，相册页上传不变。类型检查与全量 272 个测试文件通过；真实浏览器核对选图、移除、发送三步，Mariposa 只在发送后收到一份；审计包脚本无异常。
- 2026-11-23（本地验证，未上线）· `86f442c` 聊天里可以主动抽牌：抽牌的普通回合以回合 ID 记为一个逻辑回合，与心跳共用当天固定牌组，一回合约最多一张；读取工具定义即返回剩余号码；夜间、休息和心跳开关只管自动唤醒，自主预约轮不能抽牌；聊天抽完只告知已抽完，下一次心跳才回 1；聊天抽到的牌有单独的朋友圈记录。本次四个包的核查与结果记录（含兼容结论表、验收对应、审计入口）在 `docs/reports/HEARTBEAT_KEEPWARM_FIX_20261123/`。Host schema v91。在新 HEAD 上全量 271 个文件、1692 项通过；上线须先切 Content 再切 Host。
- 2026-11-23（本地验证，未上线）· `e31652f` 送给模型的图片有了像素预算：超过 75 万像素（约 1000 token）的位图在发送边界换成缩小视图，API 与 Claude SDK 两条接入、当前输入、历史和工具结果共用这一处；聊天、相册和存档里保存的原件不变，预算内的小图和 GIF 照旧原样发送。解码与缩放在带超时的独立子进程里完成，并先核对文件头声明的尺寸，生成不出视图时原样发送。实测 4032×3024、1.5 MB 的原图以 62 KB 的 1000×750 送达模型。类型检查、全量 270 个测试文件通过，审计包 38 组脚本无异常（切页旧脚本的已知超时除外）；真实识别效果尚未实测。

- 2026-11-23（本地验证，未上线）· `3052753` 相册上传不再在浏览器里预先读取整个文件，选中的图片直接作为请求体发送；回执丢失后重选的文件由服务器按原操作键核对，请求长时间无回应时给出超时提示，上传途中点击遮罩不会关掉面板。类型检查、7 项单元测试、Chromium 与 WebKit 的真实浏览器相册流程及审计包 3 个浏览器脚本通过；原故障未在桌面内核复现，仍待手机实测。

- 2026-11-23（本地验证，未上线）· `4cf1fde` 心跳唤醒事件改为并列的说话、抽卡或安静结束，并在本轮准备派发时带上当前时间；退役同日规则重复判断。乔乔本人明确晚安即进入休息状态（Host schema v91），心跳在领取、派发和发布前都受休息、夜间静默和总开关约束，被拦的正文不补发、不进朋友圈回复，也不成为下一轮协议；自主预约与普通聊天不受影响。页面只给出能兑现的预计时间和暂停原因，并可手动恢复。类型检查、前端构建、223 个单元与 42 个集成测试文件通过。
- 2026-11-23（本地验证，未上线）· `8f118b1` `chat_send_text` 的工具说明改为与实际一致：预约唤醒和自由活动轮的正文不会自动发出，要用工具；普通聊天和心跳轮的回复由宿主自动发出，不要用工具重复同一句。参数和回执不变，旧窗口的冻结定义照常可用；工具目录与信封 golden 按既有脚本重建，差异只有这段说明及其定义 ID。全量 269 个测试文件通过。
- 2026-11-23（本地验证，未上线）· `b20b41c` 预留留言列表拆成“待用”和“已使用”两个视图：归属只看交付账本，已交付的离开待用列表、仍可在已使用视图编辑和删除，投递未知单列为待确认且不会重新可抽；分页在过滤之后进行，计数与列表一致，旧留言无需回填。朋友圈的心跳先显示卡面和本轮真实发出的话，邀请、揭牌、选号、动作和结束状态收进折叠详情。全量 269 个测试文件通过。
- 2026-11-23（本地验证，未上线）· `2dfa730` 心跳朋友圈补记回应开星请求、递星、接星、建立与订正记忆关系这五类已提交动作及其源引用；只经聊天工具发话并正常完成的无卡回合改记为只说了话。类型检查、全量 267 个测试文件和审计包 35 组复验脚本通过。

- 2026-11-23（随 11 月 23 日发布上线）· `e3f514b` 四款可选 Claude SDK 模型通过现有模型目录接入原生图片，走 OpenRouter 时核对实际接收图片的型号。类型检查、四款离线图片回归与联合发布预演通过。

- 2026-11-23（随 11 月 23 日发布上线）· `778695f` 记忆工具可保留 `plan` 分类并显示 Mariposa 同事务创建或关联的正式计划 ID，配套 M `7e4366f`。类型检查及 8 个定向测试文件通过。

- 2026-11-22（随 11 月 23 日发布上线）· `1d69593` 修复心跳正式发言、耗尽邀请恢复、工具和媒体终态、来源冷却与撤回、锚点幂等、朋友圈写入映射、相册切换和上传恢复。锚点回执使用 Host v90。

- 2026-11-22（随 11 月 23 日发布上线）· `59643c7` 通话中被拒绝的工具调用正常结束活动状态，旧语音工具记录可从同一调用已送达模型的回执恢复拒绝结果。类型检查及 6 个相关测试文件通过。

- 2026-11-22（随 11 月 23 日发布上线）· `d6a6f50` 正常生成完毕的心跳直接回复在插话时仍先发布，回忆完成账本采用实际交付缺项，本轮回忆列表显示同一份获准原文邻句及署名。

先前 estómago 生产基线（太平洋时间 2026-11-21 18:27）。Host 和 Content 均运行 `joint-20261121-d5b7dd071537`，聊天库从 v84 升至 v89，内容库为 v9。配套 Mariposa 制品为 `joint-20261121-13ab68ee63ac`。

- 新窗注册 15 个常用工具和两个地图入口，包含自动唤醒、画图和聊天存档。已有窗口沿用其冻结工具定义。自动回忆以对话语气呈现，命中「我们的话」会带入所属事件正文和该记忆获准保存的原话。活动记录显示「我们的锚点」。此批也包含心跳、朋友圈和相册的联合审计修复。
- Claude SDK 在已发送的回合出错后保留最近可验证的原生前缀。隔离回环验证了超时与工具执行后上游出错两条恢复路径，工具都只执行了一次。全量 266 个测试文件、1,611 项通过。
- 切换前已备份五个数据库和启动配置。Host 和 Content 从新版本启动，Host 就绪、Content 读取、Mariposa 健康检查及前端资源校验已记录。活动窗口、冻结工具摘要及消息与模型请求数和备份一致。增加了一条记忆心跳任务，切换期间后台运行数增量为零。

- 2026-11-21（已随 11 月 22 日发布上线）· `8d343b5` 心跳首轮并列提供说话和抽盲盒，聊天保留灰字系统邀请和实际消息，抽卡与动作过程在朋友圈展示，同条记忆仅显示最新确认的修订。（首轮邀请措辞和“邀请须逐条带出抽卡规则”的口径已由 `4cf1fde` 精简替代；朋友圈默认先显示卡面和真实聊天，过程收入详情，见 `b20b41c`。）

- 2026-11-21（已随 11 月 22 日发布上线）· `4951bd6` 保留首条已确认的心跳邀请、分别记录记忆创建和修订，支持按当前窗口展示的用途搜索工具。配套 Mariposa `cae7e95` 恢复明确查聊天原文时经核准的上下文和缺项提示。

先前生产基线（太平洋时间 2026-11-20 23:26）。Host 和 Content 已切到 `v12-20261120-0b3aaa7f960f-r2`，源码提交 `0b3aaa7f960f`，聊天库 v84，内容库 v9。

- 已核实两个实际进程目录、Host live/ready、生产库迁移版本、冻结聊天窗工具定义的完整哈希及《char的星空》《char的声音》的正式回读。切换窗口内消息、回合、模型请求、后台派发、通话和内容写入计数均无增量。候选取完整 Git 归档，补齐 Host 启动所需的 fixtures 包后，三组隔离启动验收通过。
- Mariposa 线上仍沿已记录的 `joint-hold-20261120-c2a646dc015c`，其 v1.2 源端改动提交 `23b5eccf5170`。扎西德勒 v1.2 只读接入提交 `791c79138f7c`。这两个外部源服务的生产授权和启用各沿其原发布流程。

先前生产基线（太平洋时间 2026-11-20 08:42）。Host 运行 `joint-v80-20261120-1881310aaf67`，生产聊天库 v80。Content 继续运行 `full-mcp-20261120-9385da539353`，库版本 v7。配套 Mariposa 运行 `joint-hold-20261120-c2a646dc015c`。

- Host 发布沿用 03:46 上线的原生 MCP、中文工具和前端制品，叠加经复审的联合修复（实现提交 `80b24d26f82b`）。当前发布由这两部分组成。新窗默认 `direct`，切换时活动窗沿用冻结的 `deferred`。D02 将自主轨迹与提交标记写在同一事务，旧版半写记录可经手动选集续接原输入。

- 生产库 v79 → v80 清除了 2 个缺少提交后观察证据的旧时间值。其余工具副作用字段和 45 条来源绑定任务均与上线前一致，9 份冻结工具目录逐行相同。E Host、Content 和 M 均通过就绪或业务读取检查。验收期间消息、供应商请求和后台派发增量均为 0。

- 2026-11-20 19:57（太平洋时间，生产数据补录）。通过 Host 正式 Content 接口给《char的星空》`crt_mwpvngi1aa7a0892`、《char的声音》`crt_mwpvngie99c6bb22`补建两条 HTML 作品展示关系，复用已有 Mariposa 媒体正本和 E 资产 ID。按资产 ID 回读各一条有效记录，作品文件和图标引用均已确认，live/ready 均为 200。此次沿用 Host v80、Content v7 的生产发布。

先前生产基线（太平洋时间 2026-11-20 03:46）· Host 和 Content 均为 `full-mcp-20261120-9385da539353`。发布源取本次确认的完整工作树快照，沿已上线通话实现构建前端。Host schema v79，Content schema v7，Mariposa 沿 `pkg4-mcp-exit-25c6cd15568b`。

- 本批含新窗原生 MCP 与中文写入、工具回执容量控制、内容预览与存档、语音写入、生图归属与取消、来源绑定提交时间和幂等修复。前后端类型检查、前端构建和生产库隔离迁移演练通过。隔离全量首轮通过 246 个文件，补齐测试依赖及两份旧容量夹具后，7 个文件复跑通过。空档内先切 Content 再切 Host。Content 的首次 LaunchAgent 加载报错，重试后就绪；Host live/ready 与 Content 预览接口均为 200，活动窗及冻结工具摘要不变。切换期间没有增加消息、模型记录或后台派发。

先前生产基线（太平洋时间 2026-11-19 16:59）· E host `pkg4-system-guides-3661a851d849`（包 4 基础提交 `6c9aad7e8a9a`，SDK 选集引导 `4126fbbd3fbc`），M `pkg4-mcp-exit-25c6cd15568b`（代码 `d983ba2ad332`），Content `pkg2-0fb14ac`，E schema v77。

- 2026-11-19（太平洋时间 17:26，容量试切已回退）。同一发布版本上试调上下文容量，随后恢复试切前配置。回退验收时 live/ready 均为 200，活动窗保留。

- 2026-11-19（16:59，E 后续上线，`4126fbbd3fbc`）。`pkg4-system-guides-3661a851d849` 将选集引导恢复到 Claude SDK 系统提示，并在出站投影中去重旧引导。上线时 live/ready 均为 200，原活动窗保留，消息、模型请求和后台派发增量均为 0。 隔离复跑 6 个文件 72 项及 TypeScript 类型检查通过。

- 2026-11-19（15:54 初次成对部署）。E 初始发布 `pkg4-window-map-1dc2e84a24f3`，对应包 4 基础提交 `6c9aad7e8a9a`。按 [开窗映射与工具地图裁定](docs/specs/ESTOMAGO_CHAT_EXEC_V1/IMPLEMENTATION_MAP.md)，新窗提供 12 项常驻、41 项按需工具和 2 项任务工具。部署时两端健康检查均为 HTTP 200，Mariposa 的千问加载就绪。现有活动窗和冻结工具目录保持原样。16:03 完成资料迁移，estómago 身份清单引用独立的 `profile-v1.md` 与 `memory-anchors-v1.md`，I 正本在 Mariposa，全文校验为 v11，五条的旧修订和关联均已核对。资料迁移无须重启或换窗。后续新窗按现行资料和常驻目录装载。

- 2026-11-18（已上线，E 实现 `b55b655`）。同一助手回合用一个稳定气泡承载媒体、正文、思考和记忆入口；跨媒体追加的正文按已有修订顺序展示。摘要增量即时更新，思考和工具状态分别显示。模型出站回放核实 UI 排序信息与消息长 ID 均未进入聊天内容；手机浏览器核过晚到快照、展开状态、收藏、多选、复制和语音插入位置。59 项定向测试及前后端类型检查通过。17:11:05 空闲时单次重启 E，原聊天窗口保持，live/ready 200，实际提供的前端脚本与已验证制品一致。

- 2026-11-18（已上线，E 实现 `a82b2e7`）。SDK 组装上下文时过滤自动生成的账号邮箱字段 `userEmail`。原生 SDK 合成回放核实，重建底层 CC 会话并沿用 est 聊天历史后，出站消息和新会话日志均无测试邮箱；直接续接过滤前的 CC 会话仍带旧值。11 项定向测试通过。16:39:53 空闲时单次重启 E，原 est 活动窗口保持不变，live/ready 均为 200，切换期间无新增消息、模型请求或后台派发。

- 2026-11-18（已上线，E 实现 `e8973d8`）。前台聊天本轮已有正文且一批 `memory_hold` 全部保存成功时，SDK 可在后续空回复处正常结束；正常工具续轮仍会执行。移除思考摘要的简体中文要求，保留独立摘要通道。类型检查、5 个文件 53 项定向测试及原生 SDK 本机回环验证通过，含新正文、错误重试和同窗续接。16:20:29 仅重启 E 一次，live/ready 均为 200，切换期间无新增聊天、模型请求或后台派发。

当前源码基线分支为 `unified-main-20261102`（不要改用较旧的默认 `main`）；Mariposa 配套分支为 `main`。**20261106 四仓审计线**（F06/F07 P1-P7、C03、C07-C09、O 补证）已随 G4 切换与 G5 回填于 2026-11-06/07 全部上线并按 G6 关闭条件逐项✓关闭（记录见下方 G4/G5 节）；其后复审修复（7ff0b59 RF01-03、9580e69 第三轮、e762ff2 R2-M04）、结构整改 R1-R4b、相册重构/整改与 PLAN_NOT_FOUND 契约修陆续合入。**此前生产 release**（2026-11-16 二次部署，她授权『123 可以』）：E host+content `pkg2-0fb14ac`（当前 HEAD，含 RR4 全链/包1 媒体增量/停止与缓存锚/审计返修/反例3 与 **包2 全部施工：批A/B/C、DBG-04、批D、批E 文档**；启动自动迁移至 schema **v74** v74 source_bind_jobs）+ M `album-rr4-f334fab`（**同日白名单热更新：estomago_builtin 47→49 项加 plan.complete/plan.cancel 立即生效；备份 scripts/allowlist-backup-20261116-070112.json**）。身份句正本已写：`longterm-milestones-v11`（追加『你是char。宿主用户是你的妻子，你是宿主用户的丈夫。』，manifest 原子更新 hash 核对一致，v10 留档）。S `unified-20261107-87ff1d7`；O `lifecycle-startup-20261107-621d710` 不变。后续同日三次授权热修部署至 pkg2fix2-5cfe676；Codex 只读审计返修批部署至 `pkg2audit-7d44852`；**BIND 生命周期批（她授权'重启吧'）2026-11-17 部署至 `pkg2life-ffa05ca`**（content 无改动未动；M 白名单热更 54→55 含 source.bindings.of_memory；schema 随启动升至 **v76**：v75 source_bind_jobs 加 pending_segments_json+credential_blocked、v76 加 judging——整表重建保数据）。部署核验：cwd=pkg2life、live 200、**ready 503（archive degraded）**——追因发现**上一版运行期归档死信**（空正文消息 text='' 被 M required 非空语义拒 SCHEMA_VIOLATION，其后续消息 blocked）——M 修复（`11d7ffa`）已随她授权的 M 重启上线（新 release `pkg2bind-11d7ffa`、白名单兼容、health 200）；死信批与行已一次性复位（批行删除+行解绑 pending——drain 无周期器、由启动/消息发布触发，复位行将在她下一条消息发布时组批收口，届时 ready 恢复 200）。**BIND（DeepSeek 判断层）已启用并完成首批真实绑定**：40 条昨日 hold 全部终态——bound 29 / skipped_existing 3（人工已绑不覆盖）/ no_match 7（判断无对应聊天）/ failed 1（记忆已删，如实终态）；启用过程暴露并修复批C 四个缺陷（M 白名单缺 source.binding.bind 热更 49→50；绑定会话误传 E id 改收据 source_conversation_id；failed 无重试路径改有界重试 attempts<4；多修订消息收据按当前修订精确匹配——均复放实证+防回归测试，提交 f8eb66b/fdb102b/5cfe676+M af15e94）。部署核验：host cwd=pkg2fix2-5cfe676、live/ready 200、重启均发生于授权时点。**部署状态**：未部署队列已清空——2026-11-16 两次部署将 RR4 全链、包1 媒体增量、停止与缓存锚、审计返修、反例3 与包2 全部施工（批A/B/C+DBG-04+批D+批E）上线。当前源码 HEAD 测试基线 **241 文件全绿**（unit+contract+integration 三组）。**包2 剩余**：仅 BIND 启用前置=她配 `source_binding.api_key_env` 凭据并 `enabled: true`（BIND-09 真实评估另行授权）；白名单热更新/身份句写入/部署重启已于本次授权执行完毕；回执见 `docs/reports/PACKAGE2_RECEIPT_20261116.md`，交接见 `docs/reports/HANDOFF_PACKAGE2_20261116.md`。部署后 GIF 新冻结工具定义待受控滚窗自然装载。二轮交接见 `docs/reports/ALBUM_HANDOFF_20261109_RR.md`。后续部署一律 `bash deploy/macos/make-release.sh HEAD <label>` 从当前 HEAD 建新检出，勿把 start.sh 切回更早 release（会把已上线主页清理挤掉）。生成契约和 golden 仍从既有脚本派生，不手改。以下条目记录各批当时状态，当前部署与限制以本节及对应批次条目为准。

- 2026-11-18（包 4 本地阶段，历史记录）。早期实现与当时的隔离验证归档在 `docs/reports/PKG4_MCP_20261118/`。最新工具名单、装配合同及生产状态见本页 11 月 19 日条目。

- 2026-11-18（召回复审四项修复，已成对部署）。E 实现 `9c2582e`，M 实现 `8ee5596`。复合请求的事件已在窗口时，原话的缺项状态可单独进入已确认模型请求。该包不重复事件，不产生记忆引用、已读范围或观察池边界。原仓 14 个定向文件共 78 项及 TypeScript 类型检查通过。复审包 8 组反例与对照均经真实 E 回合、隔离 M 和最终确认信封核实，110 项能力合同一致。太平洋时间 05:30:27 核实 E 运行 `recallreview-b7a5295`、M 运行 `recallreview-8889d97`。切换前在途回合为 0，切换后 E live/ready 与 M health 均为 HTTP 200。Qwen 就绪，启动回填 0 个事件、0 条存词。生产未写入测试数据，本次部署未发起付费模型调用。

- 2026-11-18（包 3 召回和观察池修复，已成对部署）。E 实现 `070ec0b`、`8b9ea66`，发布 `recallfix-1e44ced`，配套 M 发布 `recallfix-9c53bb7`。太平洋时间 04:37:43 核实两个生产进程均运行目标 release。E live/ready 与 M health 均为 HTTP 200，E schema v77，Sol 持久模型覆盖为 `gpt-6.2-sol`。Qwen 就绪，启动回填 0 个事件、0 条存词。切换期间消息、模型请求、浮现作业与后台派发新增均为 0。业务反例已在隔离库验证，生产验收使用只读状态检查。

- 2026-11-18（bootstrap-pages 断言对齐 + 包4 §6.2 姓名投影上线，`b0e90ff`，**已部署** `pkg4names-b0e90ff`——她授权部署，start.sh 已切向、kickstart 重启一次、live/ready 200 无 degraded、cwd 核验通过；含 `ba93204` 姓名投影与 `db114a4` 基线行）。bootstrap-pages 此前 6 个失败经查**非时区问题**（洛杉矶/上海两时区失败逐项一致）：包3 `6895224`（已上线）把部分交付的开窗包也写入 byWindow（`complete:false` 供 coverageFor 按实际交付计账，take 不放行、下次重建），旧断言仍检查「部分交付不入缓存」、源码注释也仍写「不进缓存」。对齐为消费语义断言（`take(key)===undefined`，恢复路径 `complete:true`）并修正过期注释；生产行为零改动。修后全量 **243/243** 全绿（此前 242/243）。

- 2026-11-18（包4 §6.2 姓名投影统一，仅 E，本地实现 `ba93204`，**已随 `pkg4names-b0e90ff` 上线**）。char在历史材料里看到的宿主生成说话人标签统一为身份配置真实姓名（宿主用户/char）：自动浮现顶层 `speaker`（旧 jiaming/qiaosheng 枚举）、主动召回/续页候选卡、memory_read_full 深读 our_words/source、conversation_read 条目（旧 owner/assistant）、开窗 B 段 our_words 行首署名（旧「他/她」代词）五入口逐项改在 E 投影边界（toModel/装配）映射；M 冻结卡、底层消息 ID/修订/来源、锚点合同（本就用姓名）与 provider role/事件类型不动，第三方署名与未核实身份原样保留，旧冻结窗口已发送历史不回写。身份配置单一来源 `identity/speaker-labels.ts`（sol user/assistant_display_name）。隔离验收 `tests/unit/pkg4-speaker-name-projection.test.ts` 五入口全绿——逐项读最后已确认 provider_requests：同字回应场景（char先说、宿主用户逐字重复）新结果 `"speaker":"宿主用户"` 且已读句不重入记忆块；第三方对照 speaker 空/normalized_sender 原样、正文 user/assistant 字样逐字、信封 role 全合法。真实供应商调用 0。

- 2026-11-18（Sol 观察池超限恢复，本地实现 `8b9ea66`，随包 3 待部署）。仅 E 构造 Sol 输入时，双方原话累计超过字节预算才记 `blocked / SURFACE_SOL_INPUT_TOO_LARGE`。聊天正本完整保留，从本轮目标消息的当前修订之后重新判断，超限段不自动补判。observe、超时、检索空结果及 M 容量拒绝都保留当前观察段。原仓 6 个定向文件共 50 项及类型检查通过，正式回合隔离回放覆盖单条超长、累计超限、连续短句、传输超时、宿主截止时间和 M 空结果。上一版生成的隔离库也已验证 E 与 M 超限记录可区分。生产仍为 E `solalign-69023a7`、M `solalign-a7fe3ad`，本批真实模型调用为 0。

- 2026-11-18（包 3 召回修复，本地待成对部署）。E 实现 `070ec0b`，配套 M 实现 `97dca38`。自动浮现按实际送达的同版码点范围投影正文和邻句，部分覆盖保留未读原文及深读引用。首页及后续固定页透传显式重读，旧窗沿冻结坐标翻页。主动卡与对话条目保留内容版本和修订，复合请求保留事件并说明原文缺项，Sol 逐请求记录已知用量及未知次数。原仓 23 个定向测试文件、114 项通过，类型检查与三份既有 golden 通过。E→M 隔离回放核过最终信封，两仓 110 项生成合同一致。生产 release 仍为 E `solalign-69023a7`、M `solalign-a7fe3ad`。该批交付时观察池超限恢复尚待裁定，本批真实供应商请求为 0。

- 2026-11-18（生产 Sol 设置热更新，E release 仍为 `solalign-69023a7`）。通过浮现设置的持久覆盖启用 `gpt-6.2-sol`，实际推理档位保持 `low`，12h 缓存配置保持。隔离付费对照每档 6 例，`low` 与 `medium` 均 6/6，输出分别为 1082/1368 tokens；本次选择 `low`。另经专用 JEV 验证原文交付和同版范围短回执。Sol 12 次、JEV 3 次，均为合成样本，SDK/OR 0 次，生产无测试回合、无重启。

- 2026-11-18（包3 架构与同轮召回对齐，**已成对部署**，E 实现 `6895224`、运行 `solalign-69023a7`，M 实现 `eeead1b`、运行 `solalign-a7fe3ad`）。Sol 由正式目标回合领取，按最近明确 none 或成功浮现之后的双方原话判断，observe 延续；已验证身份只取相关原句。自动与主动 recall 可同轮，M 判精确覆盖，E 以实际请求和窗口轨迹确认范围并在出站合并，同一版本同一范围只送一次；主动回执保留引用、版本和游标。退役后台抢跑、子串覆盖、整窗来源粗排除和旧覆盖表的运行时读写。定向验证含 SDK 首轮主动查、OR/DeepSeek 出站、未派发与取消、开窗/深读/固定续页和关系/事件；TypeScript 与三份重新生成的快照通过。本次切换 E live/ready 与 M health 均为 200，Qwen 就绪，回填 0e/0w。切换期间新增主模型请求、自动浮现作业和后台派发均为 0；线上语义未主动触发。本次切换前的启动脚本已私有备份。

- 2026-11-17（包3→包4 接缝·显式重读合同，**已随 `solalign-69023a7` 上线**，`reread` 随新工具快照生效）：memory_recall / memory_recall_next 增可选布尔参数 `reread`——仅当用户明确要求重看/逐字核对/修订前确认时置 true：本次照常返回正文、不改窗口已读状态；普通查询已读条目仍返回 already_in_window 短回执。无必填理由、无确认往返、不绕原文授权（深读/第二轮仍走既有合同）；工具描述同步已读回执语义。旧冻结窗不受影响（新参数随新窗工具目录生效）。recall 批次回归 17+4 全过。

- 2026-11-17（包3 SOL_R31·Sol 合同 v3_r31 + 真实窗口共享覆盖短回执，**已部署** `solr31-88e1cb2`，配套 M `solr31-2752fea` 同批成对上线——她授权重启，2026-11-17 21:34–21:36 执行；M 生产迁移 650/650+481/481 全 Qwen、BGE 向量与权重清零，部署回执见 `docs/reports/SOL_RECALL_R31_20261116/DEPLOYMENT_STATUS.md`）：Sol 输出合同升级——plan 查询级 `need_kind/need/time_hint/speaker`（计划级退役，evidence 保留），validateSolDecision 增 route↔need_kind 跨字段校验；默认判断模板重写为 R3.1（三态/已知与新需要/已读增量/P1-P2/成对边界）；`planForMariposa` 逐查询映射（显示名→枚举）。**已读最小投影**：preparePhase 先取当前窗 `coveredDigest`（保留交付+开窗资料节选，window_trajectories 唯一事实源）进 Sol 动态输入与 M prepare `covered_context`（供 JEV already_in_context 与缓存身份）。**共享覆盖短回执**：memory_recall/next 候选正文已在本窗轨迹逐字出现→短 `already_in_window` 回执（保留 ref/版本/游标，分页语义不变；投影白名单放行）；装配去重增 `textSeenInWindow`（N04：主动 recall 先交 599 字→auto 不再重发同文全文）；read_full 保持定向深读入口不加覆盖门（显式重读表达移交第 4 包）。新增 surfacing-r31-window-coverage 3 例+既有夹具迁移；tsc 0 错。生产未动——E/M 合同成对切换须同批上线（旧 E↔新 M 互相 SCHEMA_VIOLATION），部署步骤与生产 Qwen 迁移见 `docs/reports/SOL_RECALL_R31_20261116/DEPLOYMENT_STATUS.md`。

- 2026-11-18（北京时间，已部署）E host `bind-calendar-0fb8cfa`（实现 `f6ed464`），M `bind-calendar-82b8eb4`（实现 `ad8713b`）。现有 builtin 白名单 55→56，新增只读 `memory.calendar`。E 生产库已迁移至 v77，M health、E live/ready 均为 200。11 月月格逐日对账一致，11 月 17 日 3 个桶中 2 个缺原文，日详情逐桶与 M 一致。原有 52 条归档待处理已清空。失败任务可在四季首页「日历与记忆」按事件发生日找到，由本人点击 DS 重算。

- 2026-11-17（包2·BIND 生命周期返修批，**未部署**）：按《BIND 完整生命周期返修指令》六阶段实施+双进程联验——①旧余额恢复识别 v74 英文 detail（HTTP 402）②判断在途落账（迁移 v76 status 加 judging：发出前落 attempts+请求指纹；attempts 唯一计数点=判断发出；重启不丢已发事实，服务端接收次数=E 尝试记录可对账）③M 正式 schema 登记 expected 两字段（**上线前拦下 SCHEMA_VIOLATION 阻断**）+E 段提交 expected 集=实时已确认集④段操作身份幂等键（source-bind:job:segIdx 跨进程稳定）——恢复按原键重放找回原 binding_id（键证明操作归属，替代成员交集认领；人工绑定不会被错认）⑤停机有界等待（≤30s）在途批次收口后再关库⑥通知本人可见（system.notice 进活动面板白名单+前端标签；按上海日去重；重连/刷新经持久事件可查）。**双进程联验**（两个 PID 真实 E 宿主+真实隔离 M 全链）五场景全 PASS：正常链逐段对账/判断在途停机双路径/A成功B未提交只补B/B回执丢失原键找回/人工绑定不认领；联验暴露两处收口缺陷（重放 expected 空集/STATE_CHANGED 覆盖成功段入账）已修。探针入库 scripts/probe/bind-lifecycle/。E `95ede3b`+`4d5c5ee`/M `aeda70f`；E 全量 241/241（落盘）+单元 21 组+M 定向 24。生产未动——部署+白名单 54→55 攒批待授权。
- 2026-11-17（包2·Codex 三轮复审返修批，**未部署**）：Codex 二轮验收 2 过 4 部分修复，四个残留收口——①**回执丢失认领**：恢复时按成员交集区分自写段（M 已提交回执丢失→认领入账不重写不误判人工来源；与待补段无交集才是人工障碍）②**复核→提交窗口原子化**：M bind 新增 expected_memory_version/expected_binding_ids 事务内核对（版本移动→VersionConflict；判断后新建绑定→EVENT_SOURCE_STATE_CHANGED）；E 全部 bind 带判断快照；of_memory 任何非 ok（含 404）付费前停③**无效回包防抛**：ranges 含 null→failed；runBatch 逐任务 catch（单条异常不再中止整批——B03 注释此前无实现）④**余额语义**：熔断行 batch_boundary 推进本批边界（当日零请求、次日恰一次判断）；旧耗尽四次余额任务自动转熔断次日恢复（attempts 归零）；提醒 dedupe 改**上海业务日**；第二出口=system.notice SSE 事件（本人可直接查）。E `f5d1e1c`/M `a0145fb`；source-binding 20 组+M 原子核对 3 用例；E 全量 241/241（落盘）。生产未动——部署+白名单 54→55+余额提醒同窗口待授权。
- 2026-11-17（包2·Codex 复审返修批，**未部署**——她在聊天，生产完全未动）：按《返修指令（6 项）》实施——**BIND 四项 P1**：①多段部分成功不再记 bound（迁移 v75：pending_segments_json 存剩余段+status 加 credential_blocked；恢复只补缺段不重新付费判断，联验 A 段不重写）②来源/版本复核失败即停（按**记忆**查既有绑定 M 新只读 of_memory——跨会话人工来源可见；查询/复核 503 付费前停止不写入；判断期间新建来源提交时拦截）③match=true 无范围=无效回包 failed 可恢复（非永久 no_match）④402/401→credential_blocked 当日熔断（attempts 不耗、提醒一条、跨上海日界自动复活——充值即恢复）；**writeSegments 竞态修复**（补 await）。M 配套：of_memory 能力+bootstrap 条目带正文 version（P2-5，E 开窗 vN 真实来源）+发币脚本 sys.path 修复（P2-6，原入口 2 passed）。测试 source-binding 16 组（含两项联验）+M 新定向；全量 241/241 全绿（落盘；历史偶发首次抓到文件名 exec-v1-wp1-http TOKEN 组，单跑绿无复现）。E `3cdf40d`/M `33908dc`。**待授权**：部署（make-release+重启 host）+M 白名单热更 54→55（of_memory）——与上一批余额提醒（d020c01）同窗口执行。
- 2026-11-16（三项裁决落地批，白名单已热更生效/余额提醒待部署）：①**M 清单与 E 对齐**（她裁定）：补 E 既有调用面 5 项（memory.recall.round2/emotion.context.get/plan.memory.correct/i.item.relations.correct/memory.relations.trace——深搜等此前 FORBIDDEN）、退役零调用旧项 memory.recall.status/accept、发币脚本改 import 维护脚本同一正本（46 项独立副本退役）；生产热更 51→54（M `6d89aa5`，备份 allowlist-backup-20261116-160511.json）。②**BIND 凭据/余额提醒**（她裁定：按日处理照常、余额不足才提醒）：GlmChatAdapter 识别 402 余额不足（带供应商 message）；判断失败命中凭据/余额类→幂等宿主通知（当日一条，下次正常请求投递；非聊天消息不违反 BIND-06）+warn 日志；充值/换 key 后下批自动恢复（E `d020c01`，13 组测试；**待一次授权重启后上线**）。③API 供应商错误脱敏策略——她 2026-11-16 裁定**维持现状**（保留完整错误原因；理论回显风险接受，实际泄漏未发生过且内容留在私有库，此事项结案）。全量 241/241 全绿。
- 2026-11-16（包2·Codex 审计返修批，**已部署** `pkg2audit-7d44852`）：按 Codex 只读审计 `PACKAGE2_AUDIT_20261116.md`（~/Documents/Codex/2026-11-16/…/outputs/）修九项 P1+两项 P2+P3——**BIND 六项**：多段逐段独立保存（段间消息不进成员，旧实现全局 min/max 合并扩大范围）/判断快照钉住（候选修订+记忆版本复核，编辑后冲突退出）/付费前查既有绑定（他源跳过零调用，防人工来源被自动追加；M 配套只读白名单 51 项）/dueNow 含可重试态（单独留存的 failed 也会触发）/判断服务失败≠no_match（有效否定才记）/提交时刻半开区间（恰点归下批）；**P1-6 计划续页**（M 真实两种包形+全 null 末页 cursor+total 对账——DBG-10 此前实测丢第 51 条已补正）；**P1-10 SDK 错误**（error+errors 合并进最终回执，Overloaded 类具体原因不再丢）；**P1-12 锚点消歧摘录**裁在各自已见区间+候选上限 5（节选外邻文不外发）；**P2**：milestone schema 文案改必填显式/开窗记忆行补 vN/多修订回归测试开 reverse_unordered_selects；P3 交接文档版本表与 §6 更正。**三项待她裁决未动代码**：①主凭据白名单缺 5 项既有工具授权（深搜/情绪上下文/计划关联纠错/I 关联纠错/关系追踪）+发币脚本 46 项独立清单——授权变更须她逐项批准；②BIND 首轮历史起点与补记候选 ±30 覆盖范围——产品语义；③API 供应商错误自由文本的脱敏策略——无可靠净化规则需她定。golden 三件重建（目录 +50B）+容量五点 +80 平移；全量 241/241 全绿（E `7d44852`/M `a989bcf`）。
- 2026-11-16（包2 BIND 上线运维批，**已部署**）：她授权启用 BIND（DeepSeek 专用凭据盲搬入 source-bind.env、配置 source_binding enabled）+ BIND-09 真实评估（合成数据真实调用：判断保守准确、无幻觉 id）。生产首批 40 条 hold 暴露批C 四缺陷并全部热修：①M 白名单缺 source.binding.bind（热更 49→50，M `af15e94`）②绑定会话传 E 会话 id→NOT_FOUND（改收据会话，`f8eb66b`）③failed 无重试路径（有界重试 attempts<4+达上限如实标注，`fdb102b`）④多修订消息收据混旧修订 sm→SOURCE_RANGE_NOT_PATH（按当前修订精确匹配，`5cfe676`；复放 00647 实证）。三次部署均她按次授权（pkg2-0fb14ac→pkg2fix-fdb102b→pkg2fix2-5cfe676，content 无改动未动）；收口终态 bound 29/skipped 3/no_match 7/failed 1（记忆已删）。全量 241/241 全绿。**遗留两项已排查收口（同日）**：①退役键 integrations.mariposa.contract_version 已从生产 yaml 移除（备份 estomago.yaml.bak-clean-retired-20261116；生产加载函数核验 retiredKeys=[]；siren 同名键有真实消费者保留；无需重启）；②三次单文件偶发——失败文件名当时被 tail 截断丢失，后续 4 轮复现（空闲三连跑+make-release 并行负载）全部 241/241 全绿，特征指向高负载时段时序抖动、无稳定复现路径；处置=全量输出落盘的取证教训写入交接文档 §4，下次出现按日志定位，不凭猜加防御。
- 2026-11-16（包2 批E·退役与状态报告，未部署）：按 06_STATUS_AND_RETIREMENT 输出 `docs/reports/PACKAGE2_RECEIPT_20261116.md`——逐编号实施状态（DBG-01..12+BIND-01..09，含 DBG-11 现行回执语义核证据：judge_mode 必需服务端下发/判层字段与 candidates 分开透传/WORDS_CHANNEL_DISABLED 先例"通道关闭≠无结果"，未新增 D12 测试并在报告如实标注）、验证分层（静态合同/隔离业务/真实服务/最终模型出站 NOT_EXECUTED/生产生效 NOT_EXECUTED）、退役清单（已删七项、因真实消费者保留四项、唯一待办=生产旧 I 占位文件清理归部署窗口）、保护项（M 来源领域/网关原文/审计历史等）、部署差异与三件待授权生产动作、包间交付。包2 至此施工完毕：剩余仅 §3.3 三件生产动作（白名单热更新/身份句写入/包2 部署重启）按裁定待她逐次授权 + BIND 启用需她配凭据；生产当前 `pkg1-final-87e793b`（包2 未上）。全量 241 文件全绿。
- 2026-11-16（包2 批D·交叉联验，未部署）：`tests/unit/batch-d-cross.test.ts` 三组 + archives ARC-26，全走真实生产链（fake 只在 transport 边界；真实付费未调用）。**BD-1 SDK 投影（真实 ClaudeSdkRunner→runSdkHostQuery 转换链）**——H13 存量历史→选集确认→建窗恢复：捕获 SDK query 的 systemPrompt 不含引导语，prompt 流里引导语并回后继历史消息文本块头部且两段顺序保持（DBG-07 后双投影的 SDK 侧，scriptedSdkInput 按真实重放回执协议驱动）。**BD-2 API 投影**——同一选集场景 DS 信封：两段引导语以 system 块原位出现在各自历史消息之前，A 段正本不含引导语（DS wire 拍平 content 并剥内部标记——guide 是信封内部标记、SDK 转换消费，API 侧按文本+位置判别）。**BD-3 同时聊天×BIND（B12）**——聊天回合在途（模型响应未回）时午夜晚批照常处理并完成绑定写入（桩 M/假 GLM transport）：聊天不等待、回合正常完成；任务零聊天消息写入；window_toolsets/context_selections/window_trajectories 三表不被任务触碰（跨日不清窗口的包2 面）。**ARC-26 编辑冲突×定位三法**——所见版本被编辑→锚点 STALE（给具体冲突不静默写）；latest_completed_turn 按当前修订照常建档（钉 v2）；片段已见 v2 再编辑→先报 EXCERPT_ONLY（整条不可存与版本无关，比 STALE 更根本）；未见新修订文字→NOT_FOUND（不跨修订拼已见）。批E（状态/退役/部署差异回执）随后。
- 2026-11-16（包2·DBG-04 存档直接范围写入·11-16 版新增能力，未部署）：conversation_archive 补第三种定位（与 message_ids/latest_completed_turn 三选一互斥）——**双边界锚点**：各给说话人（宿主用户/char）+该消息正文中一段连续逐字原话，宿主在 ctx.seenMessages（本次请求实际装载视野，D13 口径——模型不能自报"我看过"扩大范围）内解析为真实 (message_id,revision)。解析规则与 memory.resolveQuoteRefs 同源：同消息取最新已见修订、片段区间合并、任一整条装载=完整已见；匹配正文=effectiveRevisionText（语音可信转写同口径——记忆概述/模型转述天然不参与）。**如实语义**：边界完整已见→定位整条消息含首尾；只见节选的边界如实拒绝（ARCHIVE_ANCHOR_EXCERPT_ONLY——存档合同只收整条，不默取隐藏正文不扩范围）；内部节选成员如实排除计数；起止之间未携带序列保留缺口（段数/缺口计数进回执），不按库连续性补齐、不例行再问；同句多处/边界倒置/所见版本已被编辑→具体原因+最小消歧候选（ARCHIVE_ANCHOR_AMBIGUOUS/REVERSED/STALE，未唯一定位不写入、不静默选最新/第一项）；显式范围可含本回合已发布消息（草稿/未发布天然不在视野）。成功回执=短摘要（边界 ≤24 字摘录+段数+缺口/排除计数，不回显整段）；幂等沿既有 tool-archive 键（同 tool_call 重放同一存档）；解析内部读零副作用（D19 不产生已读/通知/投影）。写入链不变：validateRefs+M 同步收据门+协调器建档，不新建工具/表。配套 modelFailure 失败投影白名单放行 boundary/candidates/conflicts（旧白名单会剥掉消歧候选，模型收不到）。隔离验证 archives.test ARC-20..25：D14 唯一双边界一次调用定位+保存（不先读回/无付费判断）/D15 三态冲突均不写入/D16 本回合已发布可存、草稿不可见不可存/D17 滚窗缺口段数如实+节选边界拒绝+节选内部排除+未见区域引语不命中/D18 同键重放/D19 解析只读；frozen examples 的 conversation_archive 示例换锚点形态（新 schema 面经真实冻结包 invoke）。目录 +722B：golden 三件重建、容量五点按惯例平移 +≈400 token（soft 27_630/27_550/17_500、capacity 46_950、底座 16_010）；frozen 计数 56/54/47 不变；web dist 重建无变化（未动前端）。全量 240 文件全绿。批D 交叉联验/批E 退役文档待续。
- 2026-11-16（包2 批C·午夜来源绑定 BIND-01..08 新功能，未部署未启用）：**落点（先行报告口径）**——M 无任何调度设施，E 维护 tick 为唯一调度点；任务与处理状态唯一正本=E 新表 `source_bind_jobs`（v74：UNIQUE(memory_id) 幂等、状态 pending/bound/no_match/source_unavailable/failed/version_conflict/skipped_existing、判断时版本落行、绑定 id 回执留存）；绑定写入只调 M 既有 `source.binding.bind` 领域服务。**分批依据（BIND-02）**——E 侧 `tool_side_effects` 的 committed hold 事实（settle 时刻=提交侧）；日界固定 Asia/Shanghai 上一 00:00，批内新写入不入本批；范围如实=E 工具发起路径（M 原生/导入无枚举能力，回执 scope 字段写明，不宣称全量新增）。**GLM 判断（BIND-04）**——新 `GlmChatAdapter`（OpenAI 兼容 chat/completions，独立凭据 env 引用、transport 可注入、超时/断连不自动重发防重复计费）；输入=记忆正文+有界候选（hold 回合锚 ±30 条、≤60 条、双方消息当前修订）；只在候选真实 id 中选范围+短依据或无可靠匹配（合法终态不重复重判）；引用不存在 id 直接拒绝（防幻觉写入）。**写入（BIND-05）**——范围→真实消息/修订→M 同步收据 members（与 memory_source_bind 同口径）→source.binding.bind；EVENT_SOURCE_OVERLAP=已有人工绑定跳过不覆盖；版本冲突按冲突语义待重处理；未同步消息=source_unavailable 待原文落 M 下批重试。**解耦（BIND-06/07）**——维护 tick 60s 检查 due（enabled 才装配，凭据缺失=如实 skipped 零调用）；全程零聊天消息写入、不进调度器模型串行链、不唤醒不浮现不发气泡；启用不回填历史。配置节 `source_binding`（默认 disabled——生产启用需她配凭据并明确开启，BIND-09 真实评估待授权）。隔离验证 source-binding.test 五组：日界分批归属/任务幂等/无匹配终态/命中→members→绑定写入（含整段路径 4 条）/幻觉 id 拒绝/OVERLAP 跳过/传输失败如实 failed/凭据缺失零调用/零消息写入。全量 240 文件全绿。批D 联验/批E 退役文档待续。
- 2026-11-16（包2 批B·统一正本与装配 DBG-05/06/07/08/09/10，未部署）：**DBG-05 旧 I 占位退役**——A 段不再复制注入 I（历史缺陷：占位文件"i_documents 为空"与 B 段 bootstrap 真实 I 同时注入）；I 唯一注入点=B 段（M 的 I 版本体系，03_SYSTEM）；manifest 空槽/占位文件名（i-snapshot-pending.md）时 gate 跳过该校验、materials 不装载；撤 OR/DS 信封缺 I 的 IDENTITY_NOT_READY 阻断（F02 旧政策测试按新合同改写）。**DBG-06 运行规则单一正本**——FIXED_RUNTIME_FRAGMENT 代码常量退役（旧与文件版 runtime-rules 双注入、两副本措辞分叉）；唯一正本=manifest 文件版（gate 校验、A 段/SDK 同读一份）。**DBG-07 SDK 引导语位置**——引导语 system 块带 guide 结构标记：systemPrompt 组装排除之，SDK 输入组装把引导语并回后继历史消息文本块头部（保"引导语→原文"相邻与顺序）；OR 路径本就原位不受影响。**DBG-08 里程碑写显式化+称谓统一**——identity_milestone_write 的 operation 必填显式（旧缺省=write 整版替换）；配置默认称谓 用户/助手→宿主用户/char（03_SYSTEM §2）；相册携带留言称谓经参数从身份配置注入（旧硬编码"乔乔"）。**DBG-09 开窗最小对象引用**——记忆行带〔id memory_id〕（memory_update/memory_open 真实接受；不伪造过不了已见回执门的 sf_ ref）；计划行带〔plan_id vN〕；I 行注明条目入口 memory_i_read。**DBG-10 计划对账**——开窗计划沿既有 bootstrap.next('plans') 有界续取（≤5 页/≤100 条），取尽不打"还有更多"，达限/失败如实披露已载数+plans_read 入口；不再出现"还有更多…已载 2/2"自相矛盾文案。旧断言按新合同改写（F02/or-supervisor/carry 称谓/milestone operation/R11 措辞）；golden 重建；F03 容量校准 47050→46550。全量 239 文件全绿（隔离 ESTOMAGO_HOME）。批C（BIND 午夜来源绑定）待续。
- 2026-11-16（包2 批A·错误/授权/正文修改 DBG-01/02/03/12，未部署）：按 `02_RUNTIME_DEBUG_AND_SOURCE_BINDING_20261116` 执行包实施（实施前对照报告先行，完整版见执行包目录 PRE_IMPLEMENTATION_ALIGNMENT.md）。**DBG-01 供应商具体错误原因不再丢失**——OR/DS runner 非 2xx 有界读响应体取 `error.message`（旧只留 `HTTP {status}`）；supervisor 失败事件 payload 附脱敏 `detail`（≤200 字）与 `evidence` 白名单字段（旧只发错误码，errorMessage/errorEvidence 全程未发布）；前端有 detail 直接展示不再一律"可在活动日志查看状态"。隔离验证：脚本 transport 502+JSON 错误体/429+纯文本——errorMessage 含供应商原因、状态码语义不丢。**DBG-02 计划完成/取消授权补齐（源头）**——M 领域 complete/cancel 早已实现、E 工具面已接，唯一缺口是 `estomago_builtin` 白名单生成源：`update_estomago_builtin_allowlist.py` 与 `issue_estomago_hold_token.py` 补 `plan.complete`/`plan.cancel`（M 仓配套提交）。**生产绑定热更新=生产 M 库写入，待她授权时机执行**（本批零生产写入）。**DBG-03 记忆正文修订入口**——新增 `memory_update` 工具（baselineOrder 5）：M `memory.update` 领域能力（已实现已授权）此前无模型入口，写错字只能再 hold 一条、旧错误正文继续参与检索；参数沿 M 合同（memory_id+expected_version CAS，text/original_title/categories/memory_date/date_confidence 省略=不变）；`VERSION_CONFLICT` 如实给 memory_read_full 重读指引不覆盖；传输结果未知不盲重试。隔离验证 batch-a-debug（成功/冲突/未知/参数门四路径）。**DBG-12 Unicode**：全仓确认零转义处理代码——已满足无需实现，保留取证路线。目录 +1361B（C 组 46→47 共 56 工具）：golden 三件重建、容量预算按惯例平移（+≈780 token：soft 26_450→27_230/26_370→27_150/16_320→17_100、capacity 46270→47050、底座 14_830→15_610）、frozen 计数 55→56/53→54/46→47；web dist 重建。全量 238 文件全绿（隔离 ESTOMAGO_HOME）。批B（DBG-05..10 装配与正本）/批C（BIND 午夜来源绑定）待续。
- 2026-11-16（反例3 处置·按验收裁定 04d1964 复审，未部署）：**受保护文件计入实占**——上一版 `planCacheEviction` 把受保护文件从 totalBytes 一并剔除（实占 208B/预算 150B 误判不超、一个不删）；改为 totalBytes=按物理文件去重的**全部现存文件**（受保护同样占预算），可删候选仅排除受保护（任一引用仍需本地字节=整文件受保护）。`evictCacheOverBudget` 与运维 CLI 同口径生效；CLI 输出改"磁盘实占/受保护 n 个/可逐候选 m 个"分列。验收 PM-13（验收原文场景）：文件1（synced+pending 共享，受保护）+文件2（仅 synced，可删）各 104B、预算 150B——后台删 1（文件2）、受保护留存、cacheBytes=104；M 恢复后正式重试（attemptMSync）使 pending 补 synced、字节 hash 一致。反例1（升级存量误发）/反例2（URL-only 重放）按同日裁定退出必修——已修实现保留为兼容路径，不追加历史兼容补丁；生产 13 次真实生图工具调用核对（9 成功各 1 次调用、成功后同键 0 再调；1 拒后 0 重试；1 未确认操作 3 次调用=工具层重试，不据此认定供应商画 3 次）。全量 238 文件全绿。
- 2026-11-15（二轮返修·按 GLM 返修复审 P1×3+P2×2 两批实施，未部署）：**批1（生图重放与上游响应）P1-1 升级存量不误发**——v72 前旧记录 `request_fingerprint` 为 NULL，无原请求证据时本次 prompt/deliver 不能补成发布授权：saved 早退与 stored→saved 恢复统一加发布门（旧记录回读保存结果+`chat_send_attachment` 显式发送入口，回执 note 写明无法核对；有指纹新记录照常发布/冲突）。验收：审计取证脚本 prod-schema-upgrade（真实 v70→v73 迁移路径）通过——同键换 prompt 默认 send 重放，新增聊天消息 0、生成请求 0、原作品可定位。**P1-2 URL-only 应答不再重新生成**——200+完整 JSON 只含 data[0].url（旧落 failed_generation、同键重试再次付费）：适配器先就地取回结果 URL 字节（https-only/环回 http 放行、50MiB 上限、魔数须图片）；取不回落新状态 `url_pending`（v73 `result_url` 留存），同键重放只重取 URL 永不重新生成；IG-18+取证脚本验证（断取期间重放×2 生成计数仍 1；URL 恢复后同键收口保存+发布恰好 1 条消息）。**P2-3 完整错误应答保留重试语义**——defaultTransport 区分"读取中断"（连接断→body_truncated→未确认）与"完整收到但非 JSON"（按状态码分类：429 空正文→RATE_LIMITED、502 纯文本→UPSTREAM_ERROR 均可重试；2xx 非 JSON→按缺字节路径）；IG-19+取证脚本（429 重试成功上游累计 2 次；断流对照累计 1 次不重发）。**批2（缓存逐出共用规则）P1-4 运维 CLI 与后台同一套**——逐出逻辑抽为模块级 `planCacheEviction`/`deleteCacheFiles`（物理文件去重计量、LRU 按各引用最近使用、保护仍需本地字节的有效引用），`MediaService.evictCacheOverBudget` 与 `scripts/media-cache-evict.mjs` 共用；CLI 保留预演/至预算/全部候选三模式，预演与执行同一批候选、输出按实际文件数与字节。PM-12 真启动 CLI 验证（pending 保护下三种模式 0 删；M 恢复正式重试补 synced；预演目标=实际执行；执行后 M 回源 hash 一致）。**P2-5 标删别名不再保护**——blocked 集合排除 `state='missing'` 行（标删=不再是文件活跃依赖；pending/out_of_scope 保护不变）：PM-12/取证脚本 cache-delete 验证（标删 B 后 104B 超预算正常逐出 1 份、A 回源 hash 一致、B 维持 missing）。定向：imagegen/mariposa-media-master 全过（新增 IG-17/18/19、PM-12）；全量 238 文件全绿（隔离 ESTOMAGO_HOME）。复审交接的四个架构差异项（旧库携带行分类、多选文案、作品发送归属、R32/35 存档检索）未在本批范围。
- 2026-11-15（包1审计返修·按 an-z diff 审计 P1×5+P2×2，未部署）：**P1-a 滚窗携带图漏投**——携带片段在 system 块内，SDK 路径 system 只出文本+输入流滤掉 system，图片被静默丢、成功回合仍消费 next_once；修复：`sdk-host-query` 输入组装层把 system 消息的非文本块抬升为首条 user 消息（文本留 systemPrompt 不重复、账本/锚点哈希不动），装配层把携带图键入跨消息去重键集（选集同图不再双投）；无 readImage 维持未核实门。**P1-b carry-set 读失败仍滚窗**——`resolveWindowCarry` 对"content 已配置但读不到清单"（不可达/非200/正文截断/形状不对）从 warn 降级改为抛 `CARRY_SET_UNREADABLE` 明确失败（旧窗/选集保留可重试，不再冻结空计划）；content 未配置=无携带能力照常空携带；200+空清单仍合法滚窗。**P1-c 生图同键**——①`imagegen_operations` 增 `request_fingerprint`（v72：prompt/格式/尺寸/帧参数/交付选择），同键异参=`IDEMPOTENCY_CONFLICT`（旧：save_only 后同键换 prompt+send 会把第一张图发进聊天）；②外呼前登记 `calling` 行——同进程并发第二个 `IMAGEGEN_IN_PROGRESS`（实测恰一次外呼）、进程死亡后残留 calling 按结果未确认收口不自动重发（D03/D08）；③适配器新增 `body_truncated`（收到 200 头后正文断流——旧实现吞成 json:null 落 failed_generation、重试即第二次付费）→ 结果未确认。**P1-d 恢复漏发**——stored→saved 恢复分支接默认发布（与首次成功同一交付分支，旧实现直接 ok 且像 save_only）；`modelFailure` 投影放行 asset_id/creation_id（发布失败回执带已保存引用）。**P1-e 逐出按物理文件**——同字节别名共享一个文件：容量按去重文件计（旧按行重复计账）；共享文件存在未落正引用（pending/out_of_scope 如 derived_view）时本地是其唯一字节，不逐。**P2-a SDK 锚判定**——基准从"无输出块"改为"会话是否实际接收输入帧"：已送入输入未出块的打断=删锚（会话已前进）；准入拒绝/0帧0派发=保留（会话未触碰）；`no_final_result` 0 帧=保留。**P2-b stickers 拒携带**——content POST/PUT 对 stickers+carry_mode≠none 返 422 `carry_kind_incompatible`（不进共享携带集/不占十张限额）。**合同小差**——chat-client work 附件改走沙箱 /preview+iframe 渲染（不再映射 /content 下载头）；争吵存档确认文案对齐 11-15 停止裁定；media_import 回执补 asset_ref+导入回合房间内可看（资格按操作身份 turnId→房间，不放开任意 asset）；content_creations_read 预览引用只给 svg/html（video 等如实标不支持）；README 首段未部署队列补 4cfedab/189c84d；web dist 重建。测试：IG-15/16、PM-11、CARRY-ASM-4、P2-b 新增；IG-GIF 重放断言按指纹合同改全参重放；全量 238 文件全绿（隔离 ESTOMAGO_HOME）。审计关闭项（W1/留言/封存取消/通知一份/M 排除撤销）未触碰。
- 2026-11-15（包1媒体增量 M02-M07·`01_MEDIA_INCREMENTAL_20261115` 执行包实施，未部署）：**M04** 生图适配器收到完整 5xx 应答=明确失败（`IMAGEGEN_UPSTREAM_ERROR` retryable，同键重试重新请求上游）——不再永久卡 unknown（生产实证 11-12 一次 500 后同键死锁、被迫换键重新付费）；超时/ECONNRESET 维持未确认防重复计费。**M05** GIF 拼接 sheet"最长边≤3840"（生产样本：8帧@1024² 拼法 4096 被拒）进本地校验——枚举全部整格拼法取最长边最小值仍超限才付费请求前拒绝（16@1024 必拒）；存在可放拼法的组合不本地拒绝（拼法集合未知不编造，失败原因照常透传供应商原文）。**M03** `image_generate` 默认 生成→保存→发布当前聊天（`deliver=send|save_only`；发布幂等键 `tool-imagegen:<opKey>:publish` 确定性——发布失败只补发布不重新生成、重放返回原消息不重发 D06；回执 sent/message_id；描述改为"成功即已发送，不再调用 chat_send_attachment 补发"）。**M02** 附件 presentation +`work`（迁移 v71 整表重建 CHECK）——SVG/HTML 作品经 `chat_send_attachment` 隔离交付：`validateForSend` 按用途白名单分支（work 只收 svg/html、普通图片白名单不放宽）；模型投影为文本引用+沙箱预览入口（`/api/v1/assets/:id/preview`）不投位图块；`creation_save_artifact` 回执附 preview_ref/deliver_hint；前端气泡渲染留给前端重建（后端引用真实可授权）。**M06** 新增 `content_creations_read` 作品集分页读取（图片作品给 asset_ref、SVG/HTML 给 preview_ref+如实限制——F01/F02 跨窗口可达，不再依赖生成回执记忆）；`media_view` 对 svg/html 如实报限制+入口（E06）；media_search 描述指向新入口不混 scope。**M07**（宿主用户 2026-11-15 裁定"修改留言是修改不是新增，可修改/编辑/删除"）：content POST 撞已有 (kind,asset) 分支补 caption/meaning 显式更新——空串=清空、省略=保留原值，不算新增一张不占携带名额（FEED-06 旧"幂等不更新"断言按新合同改写，revision/updated_at 随实际变化推进）；工具说明写清三态。容量预算按惯例平移（目录 +2059B 以中文为主：soft 25_280→26_450/25_200→26_370/15_150→16_320、capacity 45100→46200、底座 13_660→14_830）；golden 三件重建（C 组 45→46 共 55 工具）；frozen-tool-package 计数 54→55/52→53/45→46。验收：IG-12/13/14、MEDIA-M02、M07 全链（真实 ContentServer+fake M+真服务）+ 全量 238 文件 0 失败；未调用真实付费生图（GIF 真机/客户端播放待验）。
- 2026-11-15（W1 落地·旧收藏改携带先补身份，她授权"现在可以做了"，未部署）：林石见口径"用户修改那条旧收藏、准备加入携带集合时，先补齐它的图片身份，再计算是否超过十张"——① content 新增单条相册条目 GET（`/album-entries/:id`，与存档详情同款，墓碑 404）；② host 代理对 PUT 相册条目先读条目取 asset_id、按 E 资产行补注 content_sha256（服务端事实，自报值先删；预读截断两 flavor→如实不带）；③ content PUT 分支：行内 NULL 且请求带合法 sha → 仅补身份（不动 updated_at=consume-next-once 基线）再 `assertCarryWithinLimit`——满 10 张下同字节别名改携带不再被错拒（旧缺陷 422）。附带把 W0 上传序号修复应用到 carry-hash-authority 测试文件（旧写法使别名复用同资产）。验收：真实代理+协调器+content 全链，两条 NULL 旧行改携带 200、身份=真实 hash（假自报被覆盖）、去重身份仍 10；F1-2/3 不回归。
- 2026-11-15（RR4 残留收口·`contentForward` 全调用方扫描，未部署）：她追问"你确定吧"后自查——A 类截断故障在 undici 有**两种表现**（连接销毁→fetch reject；干净半包 FIN→2xx 可解析但 JSON 失败走 bodyFailed），直连消费者两种都必须接住。逐点收口：`fetchReferenceSnapshot` 截断→null（不喂脏快照给确认事务）；`resolveContentOperation` 截断→抛错走既有 503 不可达分支（截断的 resolve 结果不是任何 outcome，防"空 200"假成功）；supervisor carry-set 读取截断→warn 降级（不静默丢携带）、consume-next-once 截断→不标已消费（同键幂等重放补）；`content_albums_read` 截断→ALBUM_READ_FAILED（不冒充空相册）；`media_view` 两个授权反查截断→503 CONTENT_UNREACHABLE（不误判无权读）；archives 路由列表/详情截断→503；`creation_save_artifact`/`imagegen` 建条目 2xx 截断→ENTRY_PENDING 保 pin 同键重试（不冒充 saved 也不提前放 pin）。验收 +C 项：半包 FIN flavor 下工具读相册报错、media_view 503；共享读取器两 flavor 均已接（catch+bodyFailed）。
- 2026-11-14（RR4 收尾 A/B·按 ALBUM_RR4_FOLLOWUP 复审，未部署）：两处闭合——**A 正文传输失败当空页**：`contentForward` 新增 `bodyFailed`（正文读取/JSON 解析失败不再伪装空对象，旧调用方按 status 语义不变）；共享分页读取器把截断/坏 JSON/形状缺失（items 非数组）一律判分页失败——封存口 unreachable+incomplete（不冒充完整空排除集）、存档搜索 unavailable（非 no_match、不发 M 检索）；建档 2xx 但正文缺字段→`CONTENT_UNPARSEABLE` 可原键重试（协调器 unknown 收口后 replay 取回真实结果）。**B 自动浮现取消贯穿**：封存清单读取纳入既有 bounded（作业取消 abort+剩余期限同时约束），signal 经端口/Host 装配传到共享分页器；prepare/validate/check 三跳 M 调用发起前均复核作业状态（取消落在竞态窗口不再发下一跳）；supervisor 终投递复核传本回合 abort 控制器。自查追加同类残留：validate/check 竞态守卫、建档截断守卫。验收（surfacing-quarrel-gate 5 项）：截断代理→封存 unreachable/搜索 unavailable 且零 M 调用；空列表/多页正例不回归；真实链第一页期间 cancelForTurn→零后续页+零 prepare+作业收口，正例多页读完+完整排除集（150 条两页）下推。E 全三组 238 文件全绿（终版树复跑）；typecheck host 过。
- 2026-11-11（RR4 补修 F1-F4·按 ALBUM_RR4_REAUDIT 复审，未部署）：四处闭合+一类根因收口——**F1** 封存清单当次不可核对→prepare 阶段即暂缓（既有 blocked 状态路径，`QUARREL_SCOPE_*`；不再"不带排除集继续检索"——派生桶无 source_ref，终检兜不住，复审两阶段时序独立复现）；**F2** `in_context_source_ids` 按 M 合同 maxItems=128 有界（W2e 去 cap 时误放开该去重提示字段，128 消息+1 编辑=129 来源曾致 prepare 整单被拒；excluded=正确性仍全量——发送点按各字段合同分治）；**F3** aria-label 改"撤销存档"并 `build:web` 重建已提交 dist（旧包 ea06a1d4c490→新包含分页/撤销文案；make-release 不自动建前端，dist 是发布正本）；**F4 根因收口**：新增共享分页读取器 `readAllContentPages`（取消贯穿每页+HTTP 合并 signal、游标停滞/非200=失败、next_cursor=null 唯一终点——语义单点定义），archives 两读者与 media 三 scope 集合读取全部改用，`contentForward` 接可选 signal，archives 工具链路把 ctx.signal 传到 content 分页与 M 检索。验收：F1 准备失败→零 prepare+blocked、恢复后新作业完整下推；F2 129 来源→in_context=128 且 excluded 不截断；F4 第一页取消→不再请求第二页/不进编码（复审同款时序）。
- 2026-11-10（RR4 整改·按林石见二次修正稿，未部署）：Codex 复审（ALBUM_REAUDIT_20261110）四组闭合+图片检索落地——**W2e 完整排除**：E 去 64/192 截断（`syncedSourceIdsFor`/prepare 全量并入），M 合同 `excluded_source_ids` 去 maxItems、规范化不截断、source.search 分块 NOT IN（>64 全量生效；验收含"无关合格记忆仍正常浮现"）；**W2 全量覆盖**：媒体集合 scope 候选分页以 next_cursor=null 为止（stickers/photos/creations 三集合；无页数上限、游标停滞按失败、检索补索引尝试即计数），补索引 tick 增相册+作品游标续进枚举（每跳 ≤3 页拉取+≤5 张编码，到尾换源），存档检索/封存读到底且 `complete` 接 prepare 下推+supervisor 终检两消费者（可达≠读全分开），content creations 补真游标+archives 路由透传+面板四 tab 加载更多；**W3 通知恰一份**：登记正本=新叶 `archive-notice.ts`，绑 content 写入成功回执（快照失败不拖延已确定的通知），协调器首次成功/恢复确认/同键重放三点幂等（dedupe 沿用原幂等键，防升级窗口双条），前台分支删；**W4 撤销按存档粒度**：M `_archived_marks_for` 两步（live 按本页、撤销跨消息按 archive_id 查整档）——部分推送/翻页标记一致；**W0** 别名测试换真正不同上传 ID（Codex 证据修正）。存档确认文案改"撤销…（只取消存档关系）"。golden 三件重建复跑；media_search 目录 +290B 致三处容量预算按惯例重标定（25_200→25_280、45_000→45_100）。方案与 v2 修订见 `docs/reports/PLAN_RR4_20261110.md`；W1（旧收藏身份）按裁定后放。E 全三组 237 文件/1318 项全绿；M 1551 过/13 存量。
- 2026-11-10（`7594272`，**已部署**）：移除聊天输入框下常驻的来电终态记录（已接听/已拒接等），保留来电横幅和接拒操作；Siren 无需修改。独立源码副本前端类型检查、构建通过，生成产物同步；未连接真实通话验证。经用户本次重启授权，生产宿主从 `fable-vision-c0087d5` 切至 `call-ui-20261110-1363302`，live/ready 均 200、实际提供的 JS 与 release SHA-256 一致；content/Siren 未重启。

- 2026-11-08（PLAN_NOT_FOUND 契约小修，`c9ec10c`，**已部署**，2026-11-08 林石见裁定）：plan_ids 契约修复——M 侧（mariposa `af0ed5b`）绑定失败独立成码 PLAN_NOT_FOUND 带全部无效 id、同事务整回滚（不自动建 plan/不静默丢弃）；E 侧 transport 透传 error.detail、薄转译 `{error_code,invalid_ids,fix}`、modelFailure 白名单放行、plan_ids 说明三句英文约束；golden 三基线按脚本重建。部署 E=plan-not-found-c9ec10c + M=plan-not-found-af0ed5b（均含此前全部未上线内容：语音条恢复 dcada7d、主页清理 832c84f、相册 P3-P5）；content 服务代码与新版逐字节一致未重启。生产实测：伪造 plan id → HTTP 404 PLAN_NOT_FOUND+invalid_ids、零落库；E/M health 200、归档同步恢复。回归：M 单测含四场景（真实/伪造/无 plan_ids/混绑回滚），E 新增 4 例+旧码兼容；est 235/237（2=并行代理 home WIP 存量）、M 1542 passed（13 失败=stash 对照证实的存量）。
- 2026-11-09（复审整改 R5/R6，`20e2917`+M 配套，未部署）：R5 四入口闭环（聊天图片星标收藏/表情上传归类/作品入表情/模型写工具 content_album_entry_write）+creation_save_artifact 保存即入作品（content v6 +svg 免桶）+非图片作品沙箱预览链接；R6 双标记（存档后 observation 推 M）/精确封存（quarrel sm 集 prepare 下推检索层排除+终检降级语义+分页全量）/存档打开链（/archives/:id/messages+面板展开原文）/同图多条留言逐条保留（carry-set 逐关系返回，去重权威归规划器）。工具包目录 +1285B：golden 三件重建+frozen 计数 52/54/45+换窗夹具软线 15.15k/25.2k。全量 235/237（2 败=隔壁 home WIP 在案）。
- 2026-11-10（Fable 5.1/5.2 临时路由，`43cea97`，**已随 `album-rr-236bee3` 上线**——在 unified-main 谱系内，随三轮整改批一同部署）：补齐 SDK 选择、SDK↔API 映射和五档思考；类型检查与两份离线定向测试通过，未动生产或发付费请求。
- 2026-11-10（Fable 5.1/5.2 SDK 图片准入修复，`f6f5de0`，**未部署**）：Anthropic 已确认两型号支持图像；在现有媒体门为 SDK 的精确型号补静态核实，不改 OR 未知型号的目录验证/拦截规则；离线 SDK 真图片块、Base64 不落库、订阅身份及已有媒体回归通过。typecheck 与两份相关测试 50/50 绿，未请求真实供应商、未重启生产。
- 2026-11-10（三轮整改上线，`236bee3`+M`b1752b0`，**已部署** E `album-rr-236bee3`/M `album-rr-b1752b0`，她授权"自检后切生产"）：自检=E 三组 237 文件/1316 项全绿（含 43cea97 Fable 路由遗留的 SDK 型号过时断言修正 `236bee3`）、M 全量 1549 过/13 存量（改动前提交复现）、合同 `--check`+字节一致（`8b730c3`/M`b1752b0` 补 source_commit 再生成）。部署：make-release 官方脚本建 E 制品；content plist bootout/bootstrap（v6→v7）、host kickstart（v69→v70）、M start.sh 改向+kickstart（release 含新 dist）。冒烟：E live/ready 200+cwd 核对、M health 200+新前端 hash、RR5 对象元数据回填 60s 内自动补齐（28 项）、归档链 6515 行全 acked、无 WARN/ERROR。部署前备份：E chat(391MB)+content 与 M formal 库（`~/Backups/20261110-pre-album-rr` + `20261110-pre-fts-reindex`）。GIF 新冻结工具定义待既有受控滚窗自然装载（不手改 window_toolsets）；真实供应商 GIF/账号预览权限与她指定的 17 场景终验收仍待她真实路径验证。
- 2026-11-10（三轮整改 F1-F3+GIF 证据修正，`fd70497`）：按二轮复审报告（用户目录 ALBUM_FULL_AUDIT 2026-11-09）闭合三组根因——**F1 携带身份**：`assertCarryWithinLimit` 去默认参数，POST 已有/PUT 两调用点显式传行内 `content_sha256`（满 10 张时同原件别名可选/真第 11 张拒/改模式不误增），代理 hash 无条件按 E 资产行覆盖（客户端自报不采信），存量 NULL 行经携带集对账幂等补齐（仅补身份不动业务时间）；**F2 固定版本合同**：E 三读者（建档门槛/检索/封存）统一按 `(message_id,revision)` 对键解析收据（检索分页续全量+500-ID 分批；封存不连带未选修订；存档原文返回固定修订附件），M `include_ids` 固定集内已发布旧修订可见、`source_fts/search_docs` 不再随换代删除（合同描述同步+重生成）；**F3 存档投影**：建档/删除经 ContentOperationCoordinator（确认同事务登记 `mariposa.archive_projection` outbox），content 存档快照读墓碑（删除确认不再永远 404），ArchiveSyncService 既有 60s 周期消费投影（M 暂败自动恢复/重启沿原键收口），M 总览与原文标记统一**撤销终态**折叠（先归并全部 observation 再分页；新增后端派生 `archived_marks`，前端不再按到达顺序折叠）；**GIF 证据修正**：仓内夹具换真实双帧（Pillow 157B/2 帧/loop=0），fake M 落实际字节+魔数 MIME，缓存逐出后经真实资产 HTTP 路由验证回源与字节保真；`size=auto` 官方形态放行、`frame_duration_ms` 下限对齐官方 20ms（golden 三件重建并无开关复跑）。M 配套同批（query/ingest/合同/前端）。
- 2026-11-09（二轮交接协议）：她判定二轮未全过、开新窗续作——剩余工作面/待授权部署队列/薄弱点清单/提交史全录 `docs/reports/ALBUM_HANDOFF_20261109_RR.md`，接手先读它+向她要最新复审结论。
- 2026-11-09（孤儿测试清理，`全量恢复 235/235`）：她授权顺手清理夏季改版遗留的 home-butterfly/home-cords 孤儿测试（源文件已删、测试未跟，§0.4 在案的 2 败即此）；此后全量基线为 235/235。
- 2026-11-09（复审二轮自查，`5715db4`，未部署）：对抗自查修正三处——存档撤销链死路（删后读详情必 404，改删前快照）、携带身份被本地查询抹 null（改 content 兜底）、GIF 帧时长自造上限（收窄正整数）；补 RR5 回推与代理 hash 补注两处测试缺口。全量 235/237。
- 2026-11-09（复审二轮 RR1-RR7+GIF，`3323671`+M`af60c87`/`901cdee`，未部署）：语音预派发失败不再被改写 unknown（M 恢复后可重试）；同字节别名图三口径（配置/规划/装配）统一按 M 对象身份去重；存档收据门槛按精确修订+删除推撤销投影；creation_save_artifact 补 M 落正/快照双门；附件对象元数据周期回推（存量 22 项缺口同链闭合）；表情编码失败不再伪装 no_match；生图快照恢复分支真实可达；**GIF 动图**：生成请求补 output_format/frame 参数（旧缺省静态 PNG=根因）+creation_work 白名单收 gif，本地全链零付费验证。golden 三件重建+夹具 8/8。全量 235/237（2 败=隔壁 home WIP 在案）。
- 2026-11-09（交接协议）：R5/R6 剩余、生产操作队列、工具目录标定/golden 再生成/测试隔离等陷阱全录——`docs/reports/ALBUM_HANDOFF_20261109.md`，接手先读它。
- 2026-11-09（复审整改 R6部分/R8/R9，`531a4ae`+M 合同，未部署）：存档 M 同步收据门槛（未同步=可重试拒绝，不提前成功）；生图快照未确认保持 stored 可补确认（R8）；M 合同生成物同步（R9）。R5（收藏/归类 UI+模型写工具）与 R6 其余（双标记/封存精确化/分页）继续排队。全量 235/237。
- 2026-11-09（复审整改 R2/R3/R4/R7，`8e37a09`+M`(R1)`，未部署）：语音回源失败收口可重试（原卡 processing 且 ASR 零调用）；通知注入从初始化信封移除（存档→滚窗→丢通知根因）；生产装配按 M hash 去重相册/选集跨来源同图+选集跨消息去块；表情集合 scope 免先发消息（成员即授权+检索前有界补索引）。R1：M conversation.get 附 attachments_meta+前端类型修复+dist 已装回 release（503 需重启 M）；R5/R6/R8/R9 排队。全量 235/237。
- 2026-11-08（语音进 M + 双份清理，`42b09da`+M webm，部分已执行）：宿主用户裁定语音同图片进 M 唯一正本（代码 v69/voice 认领先行回源取字节/oido 回源/M 白名单+webm）；存量 23 条已迁 M（23/23 双侧核验，M 限流三轮退避收尾）；**图片 38 条 E 副本已物理清理**（38/38 核验后删 36.3MiB，回源 hash 一致验证）；**语音 23 条 E 副本待部署后删**（当前生产同步读，先删断深听）。全量 235/237。
- 2026-11-08（相册审计整改第三批切片二/三，`78a099c`+`9940fd7`+M`d21908a`，未部署）：ALB-10 争吵封存自动浮现抑制（quarrel 权威集→sm 映射，注入点扣留命中来源的冻结 augment；无法定位来源的不凭相似封禁）；ALB-13 存档文本检索（M source.search+include_ids 候选限定，E archives_search 工具带有限摘录，Qwen dense 不在 source 层如实只用 BM25）；ALB-04 四入口 UI（AlbumPanel 四标签+选集栏争吵/甜蜜存档动作+携带模式切换；过时文案清理）。四个换窗夹具软线 24k→24.8k。全量 235/237。待授权：部署、M 白名单热更（+source.search）、存量缓存清理。
- 2026-11-08（相册审计整改第三批切片一，`0ec2641`+M`bc025a6`，未部署）：ALB-03 M 原文页实际看图（E 归档 ack 后补附件对象元数据 sha；M 前端 blob 渲染，失败如实不可读）；ALB-13 R33 切片（media_search scope=stickers 集合过滤，空集/不可达不放开全域）。四入口 UI、封存抑制、存档文本检索仍未做。全量 235/237（余 2=并行 home WIP）。
- 2026-11-08（相册审计整改 1/2 批，`f8c6739`+`a8f9af3`，未部署）：ALB-06 幂等键=client_operation_id+断连两类分类；ALB-05 M 落正与作品条目为成功条件（分状态重试不二次生成）+pin/commit 引用保护+media_view 作品分支；ALB-01 缓存有界化（预算+LRU 逐出+一次性脚本待授权）；ALB-07 hash 去重/选集图不进片段/同图留言保留（6+6=6 反例）；ALB-08 计划即落库+投递后停止也消费；ALB-11 通知进正常轮尾部按投递证据收口；ALB-12 停止优先 running；App.tsx 过时文案+产物重建。全量 235/237（余 2=并行 home WIP）。第三批（四入口 UI/M 原文看图/封存抑制/检索 scope）与生产部署/缓存清理待授权。
- 2026-11-08（部署协作提示，致后续部署的任何一路代理）：**HEAD `832c84f` 已是合流版**（相册全批 dcada7d 及之前 + 主页资产清理 832c84f，生产正跑 homepage-clean-832c84f）。后续部署一律 `bash deploy/macos/make-release.sh HEAD <label>` 从当前 HEAD 建新检出；**不要把 start.sh 切回 album-full-dcada7d 或更早**——那会把已上线的主页旧资产删除挤掉（直链复活，清理失效）。生图 Key 已配（ESTOMAGO_IMAGEGEN_KEY，model=gpt-image-2.6-sunburst，冒烟 18s 通过）。
- 2026-11-08（相册重构 P3 生图，`62e4384`，未部署）：OpenAI 图片生成适配——服务端 Key（credential_ref 模式，未配置=如实 UNCONFIGURED）、ImageGenAdapter（魔数校验/错误分类/超时=结果待确认不自动重发/只回 URL 不当已保存）、两阶段恢复（v67：生成成功暂存字节，入库失败重试不二次付费生成）、自动进作品（content v5 免桶图片作品）；image_generate 工具+冻结包/golden 52 项同步+三夹具容量重标定。真实远端联调未执行（无 Key）。测试 5 例+全量 234/237（2=并行代理 WIP，1=并行 flake 单跑绿）。
- 2026-11-08（相册重构 P4，`3ba33bc`，未部署）：对话存档（争吵/甜蜜）——content v4 conversation_archives 正本（非连续引用集合保序）+ E 双入口（conversation_archive 工具：精确定位二选一/最近完整回合/无定位如实拒绝；POST /api/v1/archives：争吵先停当前回合双状态分开）+ 通知单通道（工具=回执；用户=host_notices v66 装配期投递一次）+ 测试装配/golden 三基线同步。封存自动浮现抑制（跨 M）与前端 UI 待续。全量 234/236（余 2=并行代理 home WIP）。
- 2026-11-08（相册重构 P5，`b4a2364`，未部署）：滚窗真实携图——撤销 2026-10-18 textOnly（宿主用户裁定开窗包按最新）；carry-images 规划器（选集图∪相册携带去重合并 ≤CARRY_IMAGE_LIMIT=10，超限结构化阻断）；携带片段独立 system 块随首请求冻结进轨迹；next_once 窗内首次成功投递后消费（before 过滤防误吞，幂等）；估算器 1600/图同源计费；全量 233/235（2 失败=并行代理 home WIP）。P4 存档与前端四入口待续。
- 2026-11-08（相册重构 P3 切片一，`9db2dba`，未部署）：携带设置合同——packages/contracts 唯一常量 CARRY_IMAGE_LIMIT=10 + content v3 carry_mode(none|next_once|always) + 跨相册去重写入校验 + GET carry-set / POST consume-next-once（幂等）+ content-carry 5 例。部署与 P5 装配消费（撤销 textOnly、三模式合并、派发双检、next_once 消费时点）待续；同日生产已切 E=album-p2a-7e9f8ea、M=album-p2a-e3ad5c5（venv 迁 ~/Data/mariposa/venv-album-p2a），存量 31/31 媒体已落正 M。
- 2026-11-08（相册重构 P0/P1/P2a，提交号见 git log；生产切换仅 media-embedding 单服务，E host 未部署）：P0 media-embedding 已脱离开发树、跑 release `audit-fix-20261108-70c7609`（plist 备份可回滚；指纹/向量验证一致）；P2a 新媒体经 M prepare/stage/finalize 落正（MariposaMediaStore+media_assets m_* 列 v64+读回源+后台退避同步+存量迁移脚本 media-master-backfill.mjs；chat_voice 不纳入）；M 侧 mime 白名单 +svg/html、estomago_builtin 白名单 +media.*（生产库已热更，44→46）。232/232 绿。生产迁移闭环/物理清理/P3-P6 未执行——详见 `docs/reports/ALBUM_P0_P2a_MEDIA_MASTER_20261108.md`。
- 2026-11-07（第三轮复审修复：R3-M01/M02/C01/B01/B02/V01/V02，`9580e69`，**已随 `c9ec10c` 部署上线**，生产 schema 已至 v63）：迁移 v61 按哈希规则从序列移除、v62 条件重建保留 seen_sequence（v61 曾把 7 条生产 committed 行清空；committed 无消费者不回填，复审已撤销恢复建议）；v63 纠正 v59 占位误回填（生产命中 0）。i_write 崩溃缝启动归 unknown + 恢复 401/403/冲突类保持 unknown（本次恢复失败≠原远端未提交）；upsertIntent 事务内同键异参→409；finishRun run/task 同一短事务；邀请取消即收口镜像、接听准备期活动连续（归属/call/镜像同事务）；find/compare 改按实际 analysis_id 后验资格（显式新分析不再被旧自动历史封死）。配套 O `621d710`（围栏前置，已部署 lifecycle-startup-20261107-621d710）。全量 231/231。

- 2026-11-07（复审补做：R2-M04+RVO-03，`e762ff2`，**已随 G4 切换部署**）：memory_i_write 接纳即落 effect 账本（原操作身份+参数快照，迁移 v61 当时引入 i_write kind），recoverUnknownEffects 按原身份重放恢复原成功；CallPanel 挂断读取 media_close 如实展示。全量 230/230。

- 2026-11-07（用户授权同步）：沿既有 git-anon 导出推送本地 `e44cb40`..`af687f7`（结构整改 R1-R4b 六个代码提交+文档）→ 远端 `1673be1..33ff007` 快进；副本重写全量复查通过、原仓零重写；脱敏映射后本地↔远端 24 文件 45/45 行差异全部由姓名映射解释、无未解释差异。

- 2026-11-07（`88a4963`，未部署）：R4b 换窗/选集纯函数抽离——工作集估算（D06/F25/1024 裁定②/F-J-33/R21 口径）→ runtime/rotation-estimate.ts、选集容量估计三助手 → context/selection-estimate.ts，supervisor 2814→2778 行；勘察确认选集状态正本本就在 ManualSelectionService，编排视图不整体搬迁。选集/换窗 8 个定向+全量 230/230 绿。R5 memory 域待续。

- 2026-11-07（`77f2aaa`，未部署）：R4a 后台域拆分——保温派发资格门（runtime/background-keepwarm-gate.ts）与结果分类收尾（runtime/background-outcome.ts）迁出 supervisor（2910→2814 行），runBackgroundTurn 收敛为前置检查+尾部装配+循环编排；后台域定向+全量 230/230 绿。S1 让位策略经实读降级（单一闭包源已存在，四处消费点失败语义各异，合并属机械翻牌）；R4b 换窗/选集与 R5 memory 域待续。

- 2026-11-07（`e44cb40`，未部署）：四仓结构审计整改 R1-R3——删 cancelledBeforeRun/window.changed/React 死代码组；MockRunner 并入信封工具循环并退役 dv=null prompt 单请求分支（测试替身全迁移零删除，新增 HostOptions.runnerOverride 测试接缝仅 mock+TEST_MODE）；启动恢复与 Mariposa bootstrap 分页机迁出 supervisor 至 runtime/recovery.ts 与 runtime/window-bootstrap.ts（3325→2910 行）。typecheck/build:web 通过，全量 230/230 绿×3。生产仍跑 release 检出未动；R4/R5 待续，R0 裁定项未决。

- 2026-11-06（`f63c20c`，已部署）：I 写入按真实 HTTP 状态区分首次拒绝与未知结果恢复，删除泛 `CONFLICT` 判断；邀请建呼准备改由原有 handoff 执行位统一承担，初次/失败重试/成功交接/释放同源，移除路由中借响铃 pending 表示准备的补丁。删除假重启、复制恢复 SQL 及重复窄测试，换为真实 M HTTP/进程中断 4 项、邀请正式 HTTP 3 项；相关回归 22 项与宿主类型检查通过。M 联调使用既有 `scripts/verify-mariposa-bootstrap.py --case i-recovery --mariposa-repo <M仓目录>`，不会被普通 `npm test` 自动覆盖；生产 7 条 committed 历史字段无需回填。

- 2026-11-06 23:56 PST（用户授权发布/重启）：E Host 切到 `lifecycle-consolidated-20261107-ee4f9fc`，O 切到 `lifecycle-startup-20261107-621d710`，各重启一次，live/ready 均200；M/S/Content版本未变。既有备份已保存，副本预演及生产61→63迁移后核对1782条消息、4857条修订、35条附件、8条内容引用、4条书签、7条已完成执行记录和2条声音观察均未改。沿既有 git-anon 导出，修复提交本地 `f63c20c` 对应远端 `44d5459`；四仓已跟踪文件在既定脱敏映射后无未解释差异，未重写本地历史或姓名文案。未运行真实模型/真人通话验收。

- 2026-11-06（`17cf2ef`，未部署）：按反馈重画夏季水印为深蓝潮汐月弧、星点与一体英文花体，清除大面积底色；两句英文逐词核对，DOM保留无障碍正文。新构图放在动物上方留白，保留春定稿与各入口；浏览器核对图片、正文、三个原夏季热点及4项隔离主页测试通过。

- 2026-11-06（`d7a7485`，未部署）：新增与春季不同的夏天水流/湿云/星光水印，两句英文以紧凑花体分行避让图案；水印独立前景层防止草叶遮断，动物遮挡保持。春夏各自拖动/缩放/存储/显隐，春定稿保留；夏日历占位返回夏天。浏览器核对正文、原热点、显隐、独立缩放与穿窗交接，4项隔离主页测试通过。

- 2026-11-06（`d3e2264`，未部署）：修复桌面全景cover裁切导致水印开关移出左边界的问题；开关位置补偿相机横纵裁切，花瓣标记略放大加深，44px点击区不变。浏览器确认按钮从x=-41移回可见x=8并实点显隐往返，4项隔离主页测试通过。

- 2026-11-06（`551e4d6`，未部署）：固化用户定稿的春季水印位置与77%宽度，新增7.2秒轻漂浮/呼吸及左下小花瓣显隐按钮；隐藏同时移除水印点击区，按钮保留；调整模式停止动效，减少动态效果设置下禁用。浏览器显隐往返、精确布局与编辑暂停检查及4项隔离主页测试通过。

- 2026-11-06（`d7fe80d`、`0d8e8c9`，未部署）：春季新增透明水彩签名导航，图标走 chat、花体走日历占位；新增 `?adjust=signature&preview=phone` 水印专用调整模式，支持拖动、30–100%缩放、微调、复制、保存与普通预览恢复，既定动物布局不变。浏览器实测拖动/缩放/保存/刷新恢复，4项隔离主页集成测试通过；正式日历到按写入日查询记忆仍待接入。

- 2026-11-06（`df585c4`，未部署）：夏季最低引导萤火虫改为唯一相册入口；删除冬季三处相册及旧双鸟语音热点，书架改共读、雪窗改语音深听，二楼红线不变。相册返回夏天，共读/深听返回冬天，仍为明确标示待接入的占位页；浏览器实点新入口、二楼及检查窗口不与红线重叠，4项隔离主页测试通过，并补充窗口交接清单。

- 2026-11-06（`18be0dc`，未部署）：夏季许愿星/共读入口分别绑定最高金星与最低大萤火虫，以44px独立点击区和柔和亮闪引导替代整片热区；秋季朋友圈改绑右上枫叶。装饰萤火虫保留在引导点上方，动物透明包围空白不再抢走草地点击；浏览器实点三入口、检查旧热区无误触与动物转场、4项隔离主页测试通过。

- 2026-11-06（`8c5f2cd`，未部署）：补齐四季预留入口的可见跳转：日历、共读等进入明确待接入的统一占位页，星星沿用许愿星页；扩大樱花/星空/萤火虫热区，返回时按季节恢复画面，修复静态演示许愿星返回根目录的问题。既定插画与动效保持，浏览器实点三入口及返回、4项隔离主页测试通过。

- 2026-11-06（`9c49584`，未部署）：借参考视频前景掠过与远近视差节奏，冬转春改为靠近雪窗、玻璃内显现春景、穿窗后接回主页；保留全部插画和角色定稿，手机落到单春，桌面回四季。视口遮罩与相机同步，交接先恢复春景再淡出，resize取消恢复可用；浏览器逐帧/手机完整循环/缩放中断检查及4项隔离主页测试通过。

- 2026-11-06（第二轮复审修复：RF2/RV2/RB2，`01455f6`/`9b6d485`/`9f7a46e`+`b9ad57f`，未部署）：按 reaudit2 第二轮复审七个反例修复。RF2-01/02 content：advanceAccepted 让重试/恢复共用推进路径（先核对原操作事实再重放），鉴权层 401/403≠原操作未提交（保 unknown 与 pin），失败重开重新取得有效 pin——复审两反例资产 DELETE 由 200→409。RV2 深听三事实分离（迁移 v59）：analysis_adopted 逐行落定采纳，统一消费端口贯穿 get/view/analyze/find/compare 与 Source，超时占位轮的迟到结果不再可消费；取消响应读业务 body；E 重启收口全部未决观察+O 启动围栏终结未封版作业（迁移配套 O `85c613a`）。RB2-01 通话活动补齐生产者与期限：模型 invite 落 E 投影（迁移 v60、TTL 读时解释）、dial 无轮询自然到期、accept/decline 共用到期规则；RB2-02 finishRun 共同收尾（stopRun 旁路删除，run/task 资格一致）；RB2-03 让位按控制类型（kind+origin）贯穿。全量 229/229 零失败；S 424、O 单元全绿。

- 2026-11-06（复审反例修复批 2：通话/深听/后台/SDK/工具合同，`99e9828`/`e4f3359`/`d529715`/`0106c78`/`291e6f6`，未部署）：RV02 S end 通知携带 had_session 正本事实、E 按"从未连接预留≠真实通话"判定（配套 S `87ff1d7`）；RB01 Sol 门控统一——活动事实单一判定（响铃+准备+已建立）贯穿登记/请求/装配三道门+事实写入触发在途失效；RV01 深听资格贯穿——迟到 analysis_id 归属+补发 cancel、get/view 消费门、编辑/停止/未派发/重启死轮各入口 abandoned 收口、cancelAnalysis 如实返回；RB02 SDK 完成工具在 runner 控制层归一 completed（不再 failed turn/跳过维护回执）；RB03 维护轮不再 fork、成功后锚前进（协议保留合同统一）；RB04 once 任务（含 reminder）真实收口+取消终态待核+投递身份取冻结 scheduled_for+零派发恢复还原 daily 本次 due；RB05 自由活动路由接通正式分派（修 INSERT 错位+origin CHECK 迁移 v58）并经真实调度验收；RT01 工具公开 schema 与直接执行事实一致（definition_id 可选+新窗 41C/7D 完整定义预送）；RT02 Wishstar body 取消纳入未知边界；RM02 E 合同副本同步 M 重生成正本。配套 M `f1f6908`（RM01 I 领域唯一 payload——真实 SIGKILL 后同请求恢复原成功不再 409；MT-05 暂存启动收尾）、O `f88d6c0`（RV03 临时文件受登记键约束，真实 fsync 后 SIGKILL 的 .tmp 由既有消费者回收）。收口 `ce65a22`：RT01/RV01 合同变化的 golden 重录（快照 baselineNote 记录合同变化）、F03 容量再标定 44k、A06 断线断言更新为 RV01 合同。全量 227/227 零失败；S 424/424、M 19 项定向（含真实 60 秒 stale 门与真实 SIGKILL）、O 131 项单元全绿。

- 2026-11-06（复审反例修复批 1：F06/F07 RF01/RF02/RF03，`7ff0b59`，未部署）：按 20261106 只读复审四个反例修复——恢复消费者单飞标记 finally 真正释放（启动空批后运行中未知提交由真实 15 秒 timer 收口）+MAX_ATTEMPTS 筛选下推 SQL；coordinator 本地已接受身份边界（pending/unknown 同键异参 409，不再因远端无回执改写已接受操作）；模型业务幂等键去 provider requestId（续轮重试复用原操作，未知提交回 CONTENT_POST_UNKNOWN）；旧回执兼容需正面类型证据（形状同型或域ID前缀+对象事实），删 album 豁免。新增 content-rf-recovery 4 反例回归（真实 Host/ef6698b 冻结夹具），F11 补 available 退出后再引用正例。

- 2026-11-06（审计复核批：C07/C08/C09+O 补证+SDK 宿主侧，`b779842`/`3325b25`，未部署）：C07 自醒包装携带设置/原due/递交时间（迟到不重算）；C08 纯1心跳协议保留（探针首差 4→-1）；C09 工具心跳后继维护恢复（occurrence key 随维护回执变化，增量 0→1）；新增 cache-maintenance 集成测试与包内探针入库。O `3018b09`：DELETE 失败/写库崩溃/真实 SIGKILL 三故障形态隔离补证——均有既有消费者（幂等重入/cleanup_orphans），零产线改动、不新增启动清扫。C08-SDK 宿主侧 anchor/fork 本地验收（3325b25）；真实 SDK 序列与上游缓存计量单列外部。全量 226/226 零失败。

- 2026-11-06（收尾批：C03+P6+P7，`c7971de`，未部署）：C03 工具失败轮保留已发协议（下一输入接续工具往来，不重放副作用）；P6 工具直接性（tool_invoke 免读定义直接执行、过期版本拒绝）、自由活动显式入口（POST /background/free-activity，现有 task/run 有界窗口）、深听电话入口（CallPanel mode=deep_listen 全程绑定）；P7 Wishstar 取消贯通（未发出/已发出未知分开）。配套 S `8663e62`（multipart 全出口临时文件清理）、M `c075c26`（暂存目录 TTL 磁盘回收）。O 侧按审计要求需先补真实故障证据，未加推测性防御。全量 224/224 零失败。

- 2026-11-06（P2–P5 修复 + 全量收绿，`8926b6b`/`7aa9cbd`/`2493767`/`fac597e`/`4236c72`/`7e60150`/`9cbd4a5`，未部署）：四仓审计 P2 深听资格同轮终结（决定持久化 v57、终态失败、O 取消接线、助手自动分析移除）；P3 通话终局与 Sol 门控（E CallClient 幂等终局、已结束通话拒流、通话期浮现门控；S `2a5fe2f` 预留期挂断由正本承接）；P4 I 写链稳定操作身份（E 双通道幂等键 + M `5a7281a` 领域事务同提交回执）；P5 后台收尾（complete 后停发新模型请求、提醒投递 task+due 幂等、无执行者 stopRun 直接收口、HTTP 提醒旁路收口）。存量 22 个失败测试文件按现行合同对齐（容量标定重校准、退役接口勘误、golden 分类重录），全量套件 223/223 全绿。未做：P6 深听页/自由活动入口、P7 资源收尾、C03 协议保留深修——待后续批次。

- 2026-11-06（`859d500`，未部署）：四仓合并审计 F06/F07 P1 批次——content 15 条写路由统一类型化命令身份（指纹 v2；回执解析先于存在性/作者/CAS；旧 13 条回执按旧算法+资源形状受限兼容，不足待核冲突）；新增权威引用快照端点与相册最小墓碑（带版本零集合）；Host 新增内容写协调器：HTTP 前本地事务持久意图+protected pin、成功后按快照原子确认（owner 版本锚单调准入）、未知结果由恢复消费者按原身份收口，浏览器/模型/恢复共用同一实例；引用登记/解除 HTTP 入口收回（410）。隔离验收 14 项（F01—F15）全绿；存量只读 dry-run 复核生产 4 有效作品/8 成员、3 墓碑 rev2-4、13 旧回执、外部引用 0；真实回填与部署需另行授权。

- 2026-11-06（`1b3cad0`，未部署）：按用户定稿固化春夏冬角色的位置/大小/角度/图层；局部重绘秋冬窄接缝并裁切冬景右侧，秋天新增独立水彩探头姿势和原画麦穗前景遮挡。沿现有路进屋，侧滚按新起终点分道，冬季按双角色实际中心放大；旧草稿只重置已换姿势的秋天。浏览器手机比例完整四季循环、桌面拼接及4项隔离主页集成测试通过。

- 2026-11-06（`90e3110`，未部署）：四季编辑器新增每只动物独立旋转、零度回正及前后遮挡选择；保存和导出新增角度/图层，旧草稿保留原位置大小。渲染和出入场读取配置，资源版本同步防止新控件配到旧脚本；浏览器实测旋转、换层、回正、保存恢复与旧草稿迁移，4项隔离集成测试通过。

- 2026-11-06（`1ea4f13`，未部署）：位置编辑器改为水獭/小浣熊独立图像选择卡，默认单只；锁定已选对象，重叠处不再自动换选，放大后的可见区域也能拖动；一起移动/缩放改为额外勾选。浏览器验证重叠处只移动浣熊、单只缩放和原草稿恢复，语法检查通过。

- 2026-11-05（`bb892f4`，未部署）：主页新增 `?adjust=1` 临时位置/大小调整模式，支持手机/全景、四季切换、单只或一起拖动与缩放、本地保存及复制数据；两只默认视觉大小对齐，春天贴靠，春秋/步态素材改柔和同色边缘。实际浏览器验证拖动、独立尺寸、同比缩放与刷新恢复，普通主页侧滚及4项隔离集成测试通过。

- 2026-11-05（`eabd78e`，未部署）：新增春季醒趴、秋季正坐及六帧四足步态；保留夏坐/冬睡原素材，夏秋浣熊放大10%。春侧滚到夏，夏四脚走入秋；秋沿S路慢慢缩小进门消失后推镜入室；冬床中心睡姿整组放大回春。素材脚线按alpha实测，浏览器完整循环、实际步态帧与同步放大检查及4项隔离集成测试通过。

- 2026-11-05（`f4d00fa`，未部署）：按用户参考视频先修主页图层；四季改用可见脚底/床面接触点落位，原画局部草叶、麦穗和被褥形成前景遮挡，秋季前后沿既有S形小路走向门口且脚印共用路线。PNG原图、转场总时长与镜头时点保持；脚线按素材alpha实测，浏览器定格/入路检查及4项隔离集成测试通过。

- 2026-11-05（`5d20fd5`，未部署）：手机与桌面统一使用依据认可原图重构的连续水彩全景，移除底图角色并更新冬日床铺；手机取消额外放大，按四等份显示并保留自然交叠。独立角色动效与接口继续沿用，冬景热点重新对齐；430×932预览与4项主页隔离集成测试通过。

- 2026-11-05（`5cae7c7`，未部署）：四季水彩主页替换固定 iframe；手机单季全屏、桌面四季画布、独立角色侧滚/跳跃/走路/醒来循环与隐藏功能接口。430×932 手机及桌面浏览器验证、主页隔离集成测试通过；保留现有聊天/许愿星路由，其余入口留事件接口，原生 iOS 实机未验收。

- 2026-11-05（`22065bb`，未部署）：记忆保存、原文读取、来源绑定及原话摘录解耦；`memory_hold` 无需已读或同步来源，`memory_source_bind` 独立补绑，`memory_words_write` 独立补话，绑定失败不撤销记忆。旧冻结窗口携附件参数仍保存并明确告知附件未执行，新工具定义随新窗口冻结。类型检查、相关隔离回归及真实本地 HTTP 两服务联调通过；生产数据库、窗口和服务未改。

- 2026-11-04（`3df190a`，显示文案已部署）：聊天标题、工作台、活动日志、预约及记忆说话人恢复“char”，前端按现有流程重建；五个修复文件与当前 `call-fixes-20261104-c343808` 发布目录一致，前端类型检查、构建及宿主连续性回归通过。临时新增的 Opus 4.6 `[1m]` 选项已全部撤销，用户确认空档后重启验证完成；当前选择普通 Opus 4.6 / medium，未开启额外付费。

- 2026-11-04（已核对运行实例）：E/Content `8bbb246`、M `db3669f`；正式设置 revision 1，预约与心跳开启、额外自由活动关闭，日费用为明确 unlimited。旧 42 项窗/历史不改；新窗包 40 C/7 D/2 T 的生产请求尚未实测，现有后台报价门保持。[发布与限制](docs/reports/MEMORY_AUTONOMOUS_TOOLS_20261104.md)。

- 2026-11-04（`8bbb246`，P5 已部署）：独立控制预约/心跳/自由活动，明确无日上限，保留其余限制；真实隔离宿主完成再次预约与重启 noop，长正文分片保真。[本轮证据](docs/reports/MEMORY_AUTONOMOUS_TOOLS_20261104.md)。

- 2026-11-04（`ae95541`，P4）：registry 生成 40 C/7 D/2 T 冻结目录、同源 M 合同和日常前门；五分支许愿星读取含已批准 requests，旧窗薄兼容。

- 2026-11-04（`a6b915d`，已随 `8bbb246` 部署）：相册/朋友圈稳定分页，SDK MCP/API 真实图块与授权回放；草稿和撤销条目拒读，现有媒体回归通过。

- 2026-11-04（`f76d13f`，已随 `8bbb246` 部署）：P2 贯通主动召回到详情、最终交付回执和结构化续查；配套 M `0d684d0` 修原文证据、缓存身份与 runtime 19。

- 2026-11-04（`69364ad`，已随 `8bbb246` 部署）：P1 修复 emotion/trace/计划链接结果与分类多选，里程碑覆盖保护、冻结 schema 完整校验；两仓真实隔离 HTTP 验收通过。[施工记录](docs/reports/MEMORY_AUTONOMOUS_TOOLS_20261104.md)。

## 2026-11-15 · 停止与缓存锚裁定（她裁定，未部署）

- 2026-11-15（`189c84d`，未部署）：她裁定"模型开始生成回复后没有打断的地方"——supervisor.stop 对已派发（attempts running × dispatch_started_at）回合返回 409 generation_in_flight 本轮跑完；停止只在派发前有效，且此时打断不再删 SDK 会话锚（interrupted 且 !activityStarted → anchorOutcome='kept'，下一次请求照常 resume 不掉缓存），收口 RB03 注释与实现删锚的背离。已开始产出后的中断/失败仍删锚保守重建。用例对齐：mock-turn 停止改派发前停止+新增 409 闸门；F07/F20 改经关机路径 stopAll 验证工具批 fence/usage 记账（语义保留，用户停止不再可达）；A04 语音客户端断开不再打断生成（回复完成落迟到关联，Siren 侧照实 partial）。全量 238 文件 + typecheck 全绿。

## 2026-11-03 · 自动浮现预算与交付合同（裁定批次1+2，本地未提交、未部署）

依据《ESTOMAGO_MARIPOSA_BUDGET_RULING_20261103》（她 13 项裁定）：**R1/R3** 投递预算 `delivery_budget_bytes=min(4096×3, 24576)` 随 prepare/validate/check 载荷过线（同 job 同值，M 端 payload_hash 幂等校验），E 终检仍权威；跨线统一 UTF-8 bytes、量最终投影。**R5/R6** 记忆与原文分开交付——"我们的话"/事件命中只投记忆本体（原话+日期+说话人），原文模式命中投真实锚词前后各 300 字节选（〔原文节选〕标识；定位失败保持全文逐字；不随预算缩放）；复核侧邻文窗保留（R3 裁定③，相邻纠正仍达 JEV），交付侧剥离。**R2 已知后果**：不可截断且超 12KiB 投影预算的长正文永不自动完整注入，走既有主动深读入口，不视为缺陷。**R4/R8** 删除从未执行的 `max_retained_tokens_per_window`（schema/示例 yaml/RETIRED_CONFIG_KEYS 结构化披露）；M 端同步删除 AUTO×3/union60/256KiB/delivery_same_occurrence 四组死配置并升 `SURFACE_POLICY_REVISION` 6→7（在途 run 失效、判断缓存换键）。**R9** 作业调度身份改由配置 `memory_surfacing.job_policy_revision/job_prompt_revision`（默认 1/`e_surface_v1`）承担，删除冒充 M 的硬编码 1/`surface_prepare_v2`；新增迁移 v52——M 响应真实执行版本落 `surfacing_jobs.m_policy_revision/m_prompt_revision` 并记 `surface_m_versions` 日志；`integrations.mariposa.contract_version` 退役（transport 从未消费，F15；siren 侧有真实消费者保留）。验收：11-02"明明哥哥"生产数据只读重放 18,661B/6,221tokens（丢弃）→ 333B/111tokens（双门通过）。

## 2026-10-31 · Sol 自动浮现整合修复（本地未提交、未部署）

基于当前 SDK 发布源 `164b7d9` 整合 `cf7d2bf` 的 Sol 浮现功能，保留订阅优先、统一请求账本、原生历史和工具续轮。删除 SDK prompt/retain 旁路；Sol v2 仅收原话与角色，输出原话依据由宿主映射消息/修订，同需完成事实留在原有 surfacing job（不另建判断状态池）。普通空结果消费，容量/技术拒绝不消费；新对象、日期、原句及明确重查正常放行。来源详情支持前后逐片续读。新增迁移 v51，既有 v1–v50 SQL不变；生成前端按现有构建流程更新。实际 OR/CC/CLI、产品 Sol/JEV API 均未调用，生产配置与数据库未改。该整合代码不能用旧 GLM 分支的单元失败清单代替验证。


- **2026-10-31 · 麦克风入口与工具过程显示（`f003811` 已部署）**：区分 HTTP 安全环境、权限拒绝和设备错误，提供同站 HTTPS 链接，拨号前检查采集环境；工具过程按真实调用合并开始/结束，映射业务工具中文名与标识并展示错误码，刷新可从既有事件恢复。SDK 请求追加用户要求的中文思考摘要语言偏好，不翻译或改写旧记录，不改窗口与授权。隔离回归和原生回环序列化验证通过；真实手机录音及模型语言遵从由用户验收。

- **2026-10-30 · 现有窗口语音目录修复（运行版本 `af1a538`）**：生产当前窗口仍冻结在 10 月 22 日的 38 项目录，缺少接听与主动语音能力；按用户要求仅补入 call_control、chat_send_voice、transcript_read，旧定义、三工具入口、历史与窗口均不变。新增正式 HTTP→SDK→MCP→接听建呼隔离回归，证明旧目录拒绝、补齐后单次建呼。浮现开关与专用权限正常，实际消息仍由回忆意图门跳过，尚待用户给出漏判例句。

- **2026-10-30 · SDK 长效订阅凭据接线（`af1a538` 已部署启用）**：用户在手机完成官方 `setup-token` 授权，生产以私有环境文件向 SDK 传入 `CLAUDE_CODE_OAUTH_TOKEN`，继续排除 API key、其他 Bearer token、云厂商开关和上游覆盖；不启用 bare。固定 runtime 的无模型输入检查确认令牌来源、API key 未使用，相关隔离回归与类型检查通过；真实令牌不进入代码、回执正文或测试材料，实际聊天由用户重试验收。

- **2026-10-30 · SDK 订阅归属修复（`e6ea301` 已部署）**：撤掉最终 system 整体覆盖，恢复官方 SDK 自己生成的计量归属和最小身份前缀，纠正此前将订阅识别元信息一并清掉的做法；保留 est 自定义 system、原生历史适配及环境/型号/日期提醒清理。原生本机抓包、相关回归与类型检查通过；无真实模型测试，实际供应商接受情况由用户验收。

- **2026-10-29 · SDK 原生历史适配（`36b099f` 已部署）**：去掉 `<est_history>` 包装，按固定 runtime 的 stream-json 协议顺序回放真实 user/assistant/tool 记录；非生成回执不进入聊天、用量或工具执行。保持真实回合的控制通道，保留 est system 分块、原窗口、选集及规范轨迹。原生本机验证包含冷重建、历史并行工具结果、后台、评审、取消和 flag；真实供应商运行由用户自测。

- **2026-10-29 · SDK 提示清理（`e8fd7a1` 已部署）**：最终 system 覆盖为 est 原内容；仅过滤 runtime 生成的环境、型号和日期附件，保留用户原文及工具结果。官方 runtime 本机合成抓包 26 笔清理验证、工具/resume/后台/取消/flag 回归通过；HTTP 客户端仍为 sdk-ts。system 内技术计量文本会同时移除，使用 2.1.283 的早期 function hook；真实订阅端接受情况和计量影响未验证。

- **2026-10-29 · 用户修订切换语义**：替代旧“切模型即换窗”约定；SDK/API 和型号、思考等级是下一回合执行选择，当前窗口/轨迹/选集不变。SDK 按需冷重建，API 历史守卫保留内容与工具一致性；仅主动换窗或容量原因进入选集。`768472b` 为本批前基线。

- **2026-10-29 · Opus 默认与 SDK 思考等级纠正**：在 `fca1a43` 上恢复 Opus 4.6 为生产默认；SDK 思考等级贯穿原设置、型号校验和真实请求装配。Opus 4.6 四档、5.5 五档；保持 Fable 未接入和 sdk-ts。

- **2026-10-29 · SDK Opus 型号选择**：基于 `667220a`，前端 Opus 4.6/5.5 分别使用 SDK 精确型号；选择复用 runtime_settings，贯穿请求装配、窗口指纹和记录。Fable 不开放，入口标识按用户选择保留 sdk-ts；隔离模型边界验证，无真实模型测试。

- **2026-10-29 · 用户自行设置网页登录名与密码**：在已上线的 `0089cdf` 上加入“账号与密码”页和受认证保护的保存接口；密码以 scrypt 哈希保存在 0600 文件，换密更新浏览器凭据，已有 API 配对不变。登录、会话变更、SDK/API 设置及备份恢复经隔离验证；生产密码只由用户本人填写。

- **2026-10-29 · SDK / API key 自主切换页面**：在 `f2236c8` 启用规则上补独立 `/settings/model-access` 页面，聊天“更多”直达；继续使用既有 runtime-settings 正本和安全回合边界。完整 Host 登录、切换、冷重启后选择保留及零模型派发通过隔离验证，真实模型测试由用户进行。

- **2026-10-28 · 用户批准 SDK 启用规则**：额度/额外使用状态缺失不再单独阻断；明确开启或正在使用额外付费仍拒绝，API 凭据和明确 `tokenSource=none` 仍不准入。订阅型号计划为此前独立验证过的 `claude-sonnet-5`，默认策略将切 subscription-first，真实模型测试留给用户。

- **2026-10-28（SDK 思考/flag 适配，`3ca3f1b` 已上线，SDK 未启用）**：明确的 SDK refusal 接入现有路由票据，已发生 fallback 保留事实并暂停；思考缺失本身不触发路由。修正重复 flag 的终态、订阅首次切换型号显示和路由提示文案；新增原生本机思考/中断/flag 证据及 `probe-capabilities --local --apply`（只登记本机适配能力，不冒充供应商验收）。全程无真实模型测试；费用未知的准入策略尚待用户确认。18:15 PDT 已部署至 `sdk-thinking-flag-20261028-3ca3f1b`，默认 OR/生产配置不变，健康200，735条消息与442次模型请求不变。

- **2026-10-28 16:25 PDT（已部署，SDK未启用）**：代码 `3d510f6` 上线至 `~/Projects/estomago-releases/sdk-integration-20261028-3d510f6`，沿原 LaunchAgent 切换目录并重启；ready/live均200，735条消息、序号735、442次模型请求、窗口及schema50不变。配置保留 configured/OpenRouter；16:21官方只读usage仍为rate_limits=null，B01未解除。恢复点 `~/Backups/pre-estomago-sdk-20261028-3d510f6`；无真实模型验证请求。[接入与部署记录](docs/reports/CLAUDE_SDK_SUBSCRIPTION_20261028.md)。

- **2026-10-28（候选，未部署）专项修复收口**：F01 `b73ef06`、F02 `5377849`（记录面补齐 `7cbd8db`）、F03 `138bb44`；`778067b` 验证完整 Host 登录/冷重启/角色与更正记录/工具回执/人工选集。相关 19 文件 138 项通过，官方 SDK 假 API 抓包 26+20 笔；本轮零真实模型输入。10:35 PDT 官方只读 usage 仍无 rate_limits，B01 维持 SDK_EXTRA_USAGE_UNVERIFIED；正式模型理解与真实缓存未验收。[接入记录](docs/reports/CLAUDE_SDK_SUBSCRIPTION_20261028.md)。

- **2026-10-28（候选，未部署）F03 `138bb44`**：SDK 会话累计估值及 modelUsage/costBasis 进入既有 cumulative/raw 观测；请求 token、上下文与真实收费保持独立。原生 resume/fork 抓包和单/多请求计量回归通过；正式订阅准入仍待官方额外使用状态证据。

- **2026-10-28（候选，未部署）F02 `5377849`**：每笔派发保留入口、请求型号、上游响应型号与 provider；聊天、自醒、容量评审按实际请求计量，订阅优先策略不被单次 OR 回退改写。

- **2026-10-28（候选，未部署）F01 `b73ef06`**：单请求输入按来源归一化，SDK 缓存输入进入容量和记录显示；回合/会话累计不作上下文长度，缺失分项保持未知。定向 SDK/换窗/usage 回归通过。

- **2026-10-28（候选，未部署）**：Claude 订阅 SDK 接回既有宿主、MCP 工具、额度回退与设置页；合成抓包、回退/网络隔离、当前家宽 HTTP 出口及设置页已验收。代码 `1f667b9`；`13ff61e` 修正 OAuth 的 tokenSource 误判，`d9b5d33` 删除套餐名称硬匹配。官方登录完成，一笔独立 SDK 合成短消息成功，消耗订阅输入 500／输出 11 tokens，服务端报告未用额外付费；完整宿主的自动准入和真实缓存等验收未完成，新增模型请求已停止。[验收、残留与回滚](docs/reports/CLAUDE_SDK_SUBSCRIPTION_20261028.md)。

- 2026-10-27（**已部署并重启**，代码 `36d14a8`，发布目录 `~/Projects/estomago-releases/voice-reply-finalization-20261027`）：回复音频缺失仅在 Siren 明确 `audio_finalized` 后收口，迟到音频沿原 worker/操作身份补齐；旧服务缺字段时保留恢复资格。同批 Siren `a258592` 已上线；正式入口回归、四个真实 est↔Siren HTTP/WS 隔离场景、类型检查及发布目录验证通过。生产 ready=true、health 200、库 v50；735 条消息、序号水位、442 条模型请求和当前窗 38 工具均未变，零收费验证请求。回退备份：`/Users/owner/Backups/pre-voice-reply-finalization-20261027-201518`。

- 2026-10-27（**已部署并重启**，代码 `b167284`，发布目录 `~/Projects/estomago-releases/voice-backend-20261027`）：回复音频与 Source 同步失败可恢复，打断后的正式回复保留关联；正文断流按同一操作找回资产，旧未接机会在回拨后及派发前失效。13 个相关回归文件（56 项）及类型检查通过。配套 Siren `6505648` / oído `8d74ee1` / Mariposa `7d0e002` 已同批切换；四服务健康为 200，est ready=true，数据库 v50，原 735 条消息及水位未变，验证新增模型请求为 0。Siren→est 复用既有 Core 令牌，归档 worker 仅补 `source.attachments.sync`。当前聊天窗仍冻结旧 38 工具，新语音工具须经既有换窗流程生效；没有自动换窗。回退资料：`~/Backups/pre-voice-backend-20261027-160943`。未做真机或真实收费语音验收。

- 2026-10-27（集成树现有改动分批入库，未部署）：`98d08a8` 保留召回操作引用及续查归属；`1ff8708` 接入语音消息、观察派发快照、通话记录与归档接缝；`9012a1d` 对齐通话前端协议并同步构建产物。本轮复用已核实的隔离审计结果，补跑前端协议、信封 golden 与召回投影三份测试通过；静态产物与现有构建流程重建结果逐字节一致。此批仅整理已有改动，第三方审计发现的取消费用边界、迟到分析、记录与归档关联等问题仍待修复，不代表后端整体验收通过。
- 2026-10-23（隔离审计修复，**她批已切生产**）：同轮浮现/自主预约/睡眠保温、真实派发预算、正式SSE发布、DS协议与异常轨迹收口；EST407/M221定向验证通过。代码 `3aa0164`。[联合交接](docs/reports/SURFACING_WAKE_KEEPWARM_AUDIT_20261023.md)。同日她批由程知行落地部署：分支 fast-forward 至 `c06d62a`，发布目录 `surfacing-audit-20261023`（EST unit 36/36+integration 4/4 复跑，真实 DS 链 5 阶段过零 OR）；审计所报「浮现开关配置回退」经三证核验为**误报**（生产 YAML 段在、旧码解析 true、进程凭据在），部署后 enabled=true 保持；自醒/心跳开关 false 与预算 null 未连带开启；schema 34 不变；备份与回滚见 `~/Backups/pre-surfacing-audit-deploy-20261023/MANIFEST.md`。
- 2026-10-23（分支 `audit-fix-joint-voice-20261023` 叠加，未部署）：R5 无转写入口+深听 UI：录音门禁改为输入设备可用（不再绑死 Siren——ASR 失败/unknown 的语音附件照常发送，服务端持可信状态，unknown 绝不自动重放转写防双收费；图片仍须 ready）；oído 六工具 façade 补齐（oido_capabilities/view/find/compare——view/find/compare 与 get 同门会话绑定+活资产复验；view 原生图块直送主模型未接通如实声明）；深听 UI 三端点（analyze/overview/image，同工具门）+VoiceBar 深听按钮展开（测量图+观察+限制如实展示）；dist 已重建。**浏览器真实 DOM 验收未执行**（合成层测试绿；按前端规矩待她验收窗口或下批补）。
- 2026-10-23（分支 `audit-fix-joint-voice-20261023` 叠加，未部署）：R4 voice ingress——Siren CoreBridge 同窗电话入口落地：`POST /v1/chat/stream`（合同逐字段对齐 http-core-bridge：NDJSON delta*→done|error）；Bearer 对 `ESTOMAGO_VOICE_INGRESS_TOKEN`（未配置=503 fail-closed）；同窗=supervisor.enqueue 共用串行链/窗口冻结工具/轨迹/计量，正文一份进主聊天留存并流式回 Siren；断开=stop 同管线（fence+中断，已生成原文保留）；打断/失败/完成三终态各有明确 NDJSON 语义。A 链浏览器/设备维验收待 R5 前端批后一起做。
- 2026-10-24（第四追加，未部署）：她三指令——①拒接事实删后半句；②她发起通话·char可拒（dial_requests 迁移41+dial 三端点+call_control accept_call/decline_call+CallPanel dial-first；他拒绝的话=同轮正文落会话；她取消/45s 惰性过期/迟到 accept 如实）；③她裁定探针 3/4 夹具问题非 bug→改合法源夹具，探针 11/11、全套 169/169 首次全绿。
- 2026-10-24（同分支第三追加，未部署）：拒接留言调度两态（她拆分）——她拒接→char [program_fact] 反应轮说一两句落会话；call_control cancel→取消邀请+附带说话轮；幂等+同串行链+代理容错；迁移40（插序错已修）。invite-reaction 3 绿。
- 2026-10-24（同分支第二追加，未部署）：她授权新 DS key（OR 未动）——真实 DeepSeek 维首次取证（文字两轮+电话轮全 completed、wire 完整前缀守卫真实流量零误杀、真实缓存命中 97.9%/98.4%、电话轮 200/流式/1577ms、幂等重放零派发，三轮 <$0.01；探针 real-ds-verify 可复跑）；A11 柔性挂断（call_control end→Siren hangup-request 立即回执→正文 drain→linger 15s 可配→新输入取消/到期 model_hangup；soft-hangup 4 绿）；V06 逐字谱分页 UI（prosody 端点+组件，浏览器两页实测）。
- 2026-10-24（同分支追加，未部署）：协议①②接线——call_control 拨号工具（invite/status）+来电横幅/未接拒接卡片（owner 代理 Siren 邀请，内部凭据不进前端；接听进现有通话面板）+通话原声链（ingress 收 audio_ref→服务间取回 WAV→绑消息附件→oído 快证据 600ms 有界随转写进模型，失败降级纯文字轮）；b8 四测试绿+浏览器拒接/接听两路径实测；golden 显式重建（目录含 call_control）。
- 2026-10-24（分支 `audit-fix-joint-voice-20261023` 叠加，未部署）：GLM CallHome 原位吸收执行轮（包 GLM_CALLHOME_BUGFIX_EXECUTION_20261024）：B1 模型边界九项（oido_view 图文分路+vision 原生图块/迟到复验/转写须已发布附件/UTF-8 字节分页/快照游标/DS wire 完整前缀守卫/幂等键/删除闭环，迁移38）→B2 电话 P0（voice ingress 过 owner 前专用鉴权+同一生成流语音抽头句级成帧+幂等接纳排队取消重放+正式电话面板+A04 memory_only 门，迁移39）→B3 RE-15 深听 UI 状态隔离→B4 索引公平退避→B6 平台音频合同冻结；REV-E01~10/R2 探针绿，r3-r8 探针 3 项结构性矛盾已记录（补充语义测试覆盖）；探针文件 9/11——3/4 与同文件 6/7 用同一无消息夹具期望相反结果（结构性矛盾，不可两全：满足 3/4 须放行未发布草稿=违反 RE-07），其合法源合同由 b1-supplementary 全绿覆盖；8 于 1024 修复（续读可用性默认 false+装配点全显式））。
- 2026-10-23（分支 `audit-fix-joint-voice-20261023` 叠加，未部署）：R8′ 索引后台独立边界：mediaSearch 检索路径不再前台顺序补索引（此前 ≤200 图占同会话串行链）——pending>0 如实报 `coverage:'incomplete'+pending_index`，与 no_match 分开；补索引移独立 setInterval 循环（`media/index/backfill.ts` ≤5 图/跳/单飞/独立中止，不经 BackgroundScheduler——调度器模型执行经 enqueueBackground 进同一 runSerialized 链，搬进去只是换入口排队）；新增 roomsWithUnindexedImages 查询；既有 media-index 测试按新架构预索引（走后台同一路径）。
- 2026-10-23（分支 `audit-fix-joint-voice-20261023` 叠加，未部署）：R3′ est 转写分页（她批 R3P 方案）：长转写首页 2400 字（UTF-8 ≤~7.4KB 含标注在 8192B 预算内）+新工具 `transcript_read`（无 cursor 从头读、翻页带 next_cursor；游标绑定 asset+offset+总字数，读取按会话+活资产+可信转写 join 复验，源变更=TRANSCRIPT_SOURCE_CHANGED 如实报不静默重读）；当前输入与历史语音块统一分页，不静默截断。
- 2026-10-23（分支 `audit-fix-joint-voice-20261023` 叠加，未部署）：R2 DS 继续态政策批（她 D3 裁定方向 A 先离线）：schema 36 `windows.reasoning_replay_policy` 随窗冻结——仅官方直连 deepseek-flash/v4-pro 新窗启用 `ds_tools_all_turns_v1`（最终 assistant 与工具 assistant 的 reasoning_content 全随轨迹保留、跨用户轮回传，E08 两根因修复：supervisor 最终分支丢弃+落轨迹全局剥除）；旧窗/旧型号/代理一律 legacy（D01 断言原样保留）；DS 跨轮守卫改以**上一笔已完成回合实发 wire** 为独立证据核对轨迹前缀（role/长度/继续态，不再两份同源派生）；records 粗估计入继续态。全量 153/153 绿。
- 2026-10-23（分支 `audit-fix-joint-voice-20261023` 叠加，未部署）：R1′ 基线收敛批（她本轮裁定：不整组恢复白名单字段/不恢复日期 exact 门；note 指引进工具描述）：`memory_recall_next` 描述/投影 has_more 接缝修复（pagination 块恒带 has_more——旧冻结窗新回执可完整续读，新窗读块存在性；无块=本次固定结果集已尽非全库穷尽）；"数据非指令"进 memory_recall 稳定描述；13 个基线红测试分层收敛（白名单合同 bd677ed 口径引用+业务反例保留；夹具补真实 db/钉 legacy；golden 显式重建——B 含已批初始可读工具清单，空工具清单回归保留）；全量 152/152 绿+tsc 0。
- 2026-10-23（隔离审计分支，未部署）：联合语音独立审计修复：`f870780` 声音证据会话/源绑定与schema v35、模型投影/取消；`15922ae` 暂停录音及迟到附件、重建正式前端；`7ebdf8d` worker真实版本/认证/fake与向量门；`b70bf34` 完整JSON Schema执行。`767ca23` 转写来源核验及媒体重定向防护。[验收边界与未闭合项](docs/reports/JOINT_AUDIT_FIX_20261023.md)。

- 2026-10-22（分支 `voice-joint-20261022`，未部署）：三仓联合语音批 `JOINT-VOICE-20261022`（林石见施工包）est 部分——oído 深听接入（integrations.oido，默认未配置零行为）；无转写语音门控改造（听觉可用→结构化引用进入可按需深听，不可用→阻断语义不变，历史投影零变化）；oido_analyze/oido_get façade（会话绑定权限门）；前端录音暂停/试听/录音时暂停播放；媒体 embedding worker（fake 后端，EG2 真实权重未下载）+图片语义索引 v34+media_search（权限门/不混库/删除失效）。commit `c45504f`+`769e3a4`。**2026-10-22 她批已切生产**：发布目录 `voice-joint-20261022`（含保温批 v33 一并生效）+v34 迁移；oído/媒体 worker（EG2 真实权重 rev `914f7f89142e`）launchd 上线（`com.charstarearth.oido`/`com.charstarearth.media-embedding`）；合成 WAV 生产链路烟测过并已清理。
- 2026-10-22（分支 `wake-keepwarm-20261022`，未部署）：她六项反馈批——回忆门宽召回（116 条生产判定全 skip 的修正：陈述式回忆触发+词表扩变体，原 66 条矩阵零回归）；里程碑条目化（read/add/revise/remove）；浮现区挂载即拉取默认展开；回最新改微信式圆点；MCP 39 工具勾选清单待她批；掉缓存取证=OR 上游间歇丢失（同 1019，$0.199 一次，前缀指纹无漂移）。I_FORBIDDEN 已修（mariposa 白名单热更新 14→44 项，生产已生效，见 mariposa `23b777d`）。[六项报告](docs/reports/SIX_ITEMS_20261022.md)。
- 2026-10-21（已部署）：三级记忆读取，首层保留一个 memory_ref，普通详情不带来源纠错元数据；关系/原文可直接读取，沿用同桶原文链路。代码 E `9a81173` / M `5c8a816`，数据与缓存指纹不变。[验收、兼容与回滚](docs/reports/THREE_TIER_MEMORY_PRODUCTION_20261021.md)。

- 2026-10-22（分支 `wake-keepwarm-20261022`，未部署未开启）：char自主预约唤醒 + 心跳保温整链改造——她 1022 施工包 `ESTOMAGO_WAKE_KEEPWARM_GLM_20261022` 落地：聊天/自醒/心跳/换窗共用同一会话串行链；60min 冷却与心跳零工具/单请求/128 输出封锁退役（她 U02/U06 裁定）；预约正本（wake_manage 工具+HTTP 共用幂等/CAS）；真实发布锚点 L+50 分保温计时（维护回执 CAS 技术续温）；纯"1"=维护回执不进聊天/记忆，实质行为共享轨迹；真实费用预占不再恒 0；schema v33；两项开关默认关闭。[实现与验收](docs/reports/WAKE_KEEPWARM_20261022.md)。
- 2026-10-21（已部署并核验）：模型输出白名单、MCP 默认单份 JSON、按需工具和发生日期修复；固定版本在 Projects 发布目录运行。历史/缓存指纹一致，零 OR 验证请求。[部署、路径故障恢复与回滚](docs/reports/MODEL_OUTPUT_PRODUCTION_20261021.md)。

- 2026-10-21（代码 `bd677ed` 已验证，未部署）：模型结果字段白名单；保留操作引用、并发版本与业务正文，修复发生日期被置信度置空。[输出合同与边界](docs/contracts/model-result-whitelist.md)。

- 2026-10-21（代码 `af4fb6f` 已验证，待部署）：新窗按需工具定义，旧窗持久冻结；记忆模型视图去除内部元数据。[实现与验证](docs/reports/DEFERRED_TOOLS_MODEL_VIEW_20261021.md)。

- 2026-10-21（代码 `05e05c5` 已验证，待部署）：JEV v4语义输入去重，注入仅date/text，后台引用支持同桶全量；OR通道准入限制保留。[实现、验证与状态纠正](docs/reports/JEV_SEMANTIC_PROJECTION_20261021.md)。

- 2026-10-21（已开启并核验）：JEV自动浮现，代码 `c0f31c2`；窗口/轨迹与JEV缓存哈希保持不变，零OR验证请求。[生产入口与回滚](docs/reports/JEV_SURFACING_ACTIVATION_20261021.md)。

- 2026-10-21（已独立部署，基线 `ee8e398`）：模型推理档位按已核实能力收敛；默认为未选择，取消选择清除覆盖；删除容量提示括号文案，前端资源加内容版本号。生产入口位于 `Documents/Codex/2026-10-21/1-2/release/estomago-effort-20261021`，不包含 JEV 未部署批；部署与回滚记录见该任务目录 `DEPLOYMENT.md`。

- 2026-10-21（工作树，未部署）：JEV 同轮浮现校准、15秒总预算及编辑重发新修订任务；缓存前缀不变。[验证说明](docs/reports/JEV_SURFACING_CALIBRATION_20261021.md)。

- 2026-10-21（工作树，未部署）：换窗参数语义对齐——`soft_limit_tokens` 默认 64k→600k（她 10-17 裁定，与生产 yaml 一致；今日裁定口径：600k=自动换窗最高上限强制换窗、换窗前走既有 hold 提醒；手动换窗随时可换无 hold；128k `ui_reference_tokens` 纯界面零强制）；schema/review-policy/supervisor/policy-constants/example.yaml/AGENTS/EXEC_V1 合同七处"64k 基线"口径同步；测试退役键 `warning_tokens` 传参拔除；生产 yaml 拔 5 个退役键（零行为差异，下次重启读入）；138/138 绿、tsc 0（另一路 09:49 重启生产已载入此批，零行为差异）。同日续批（她裁定）：EXEC_V1 封条删除——`PACKAGE_MANIFEST.json`+`tools/preflight.py` 删除（封条自 1011 签发起即与包内文件集不符、无自动化查验、基线早被超越），verify_package.py 摘封条段只留合同体检→首次真 PASS（1748 checks）；生产 yaml 填 `model_context_capacity: 1000000`（她确认+OpenRouter 公开元数据核实 opus-4.6 context_length=1M；threshold_status=measured；硬门安全上界 971,808；**写于 09:49 重启之后，下次重启才生效**，换模型须同步改）。

> 自建聊天宿主：统一聊天入口 + 模型驱动宿主（OpenRouter 主用 / **DeepSeek 官方直连** / Claude Agent SDK 保留）+ Mariposa 唯一正式记忆。产品显示名 **estómago**；仓库/进程/配置键用 ASCII `estomago`。

三个模型驱动（身份映射互相隔离——session 命名空间与上下文指纹分域，切换强制换窗）：
- **OpenRouter**：规范 §6 主接入；凭据待她授权（A1 门）
- **DeepSeek 官方直连**：2026-10-05 她裁定新增（`runtime.provider: deepseek` + `config.deepseek` 段），独立驱动直连 api.deepseek.com，不经 OpenRouter、payload 零 OR/Anthropic 专属字段（无 cache_control/session_id/provider/plugins）；**当前唯一完成真实外网验证的通道**（DS 官方 key 冒烟 SMOKE_PASS）
- **Claude Agent SDK**：保留；她的 Claude 账号 1005 被封，实测凭据暂不可用（mock/合同层回归不受影响）

## 本轮跨项目退役

- **2026-10-15（工作树，未提交）**：按用户指令退役 Mariposa 独立纪念日
  开窗段及本宿主消费；Superposition 保持重要日期正本。长心情分页、
  纪念分类和作品保留。见 [归属、退役与复跑方法](docs/anniversaries-bootstrap-contract.md)。
  之前的 66 发生项联调是已退役接口的历史证据，不能作为当前功能宣称。
  开窗失败已分级：普通长心情失败仅舍弃该条全文，原快照复核后保留其他资料；
  快照失效从首页重建，资料缺失有独立系统告警。未部署生产。

## 2026-10-19 · 编辑与历史分页上线

- **2026-10-19 09:21 PDT（已部署，源码未提交）**：原位编辑、最新未获上游响应的失败消息编辑重发与直接重试；同消息新 attempt、幂等回执和原窗约束；两处输入框 Enter 换行、Cmd/Ctrl+Enter 提交。聊天历史首屏50条、上滑分页、北京时间日期定位和回到最新；快照事件游标替代全量回放，历史思考按需读取。已合并到 `4bf4892`，保留手动换窗前记忆检查恢复；schema v30。已备份并重启主服务，静态产物与测试版一致；窗口与轨迹哈希不变，发布核验零模型生成。

## 首页接线

- **2026-10-20 · 首页性能与历史资源清理（019e560）**：保持现有构图，新红线上移 5px；动画限制 30fps、隐藏页停帧、减少重复图片下载与画布像素，合并当前样式并删除 11 项废弃资源；19 项相关测试通过，本机同条件 6 秒测量绘图调用减少约 75%、动画回调耗时减少约 65%、首屏少下载约 1.5MB。
- **2026-10-18（深夜）· 多选（人工选集）改造（她裁定：多选只带文本、交互参照微信、风格与前端一致，114/114 绿，已部署）**：服务端 `projectRevisionBlocks` 新增 `textOnly`——选集历史装配图片只产占位文本（caption/语音转写照常），不产视觉块、不触发视觉门；当前输入与追赶投影不受影响。前端重做多选模式：左缘微信式圆圈（选中=#c96442 实心对勾）、整条消息可点切换（aria-pressed）、header 计数条「已选 N 条 · 只带文本，图片不带入新窗」、底部三键操作栏（取消/不带历史/带所选换窗（N），零选禁用）、媒体消息显示「[图片]/[语音]」占位、消息操作排隐藏；旧提示条入口按钮退役。测试：MEDIA-07（textOnly 投影）+ react-selection-controls 3 项（真组件渲染）；隔离实例浏览器 DOM 实测三态（登录→选/取消/退出/确认按钮状态+截图视觉确认，端口 18800 已清）。
- 2026-10-20 d8f10ef 她的在途消息历史/重试/原位编辑批入库（127/128，homecoming 前端 3 断言留红待第 7 项）
- 2026-10-20 34c3f33 审计分支 rebase 合入（R02 最终准入/R05 后台事件/R06 恢复快照/R07 工具生命周期/golden 字节基线；codex 前端包跳过留待）
- 2026-10-20 f6154fc P2 一阶段 recall 卡出站投影（五字段内部化+matched 合并）
- 2026-10-21 6ff2474 编辑生命周期修订失效一致性（路由 edit 补通知+reason_code；E-LC1..9）
- 2026-10-21 8e52eba time_context 终版紧凑单行（PT 小时取整/只留距她/条件 new day，225B→52B）
- **2026-10-18（夜）· 发图阻断修复+vision 批收尾（程知行接手，113/113 绿，已部署）**：她发图报 `MODEL_VISION_UNAVAILABLE` 的根因=视觉能力核实只存进程内存（重启清零）且目录查询在发消息关键路径上同步执行，查询失败即整轮阻断（10-17 13:23 生产实证）；接手另一路 vision 半成品（24h 缓存+双时钟防回拨+临时失败沿用 48h+前端明确提示）并补最后一环——config 新键 `openrouter.vision_supported_models` 人工声明优先于目录发现（Claude Opus 4.6 支持图片是公开事实，声明命中零目录查询、直接放行；未声明型号保持 §6.1 未核实=阻断不猜），生产 config 已声明 opus-4.6。新增 MEDIA-05c（声明放行/零 fetch/图真实进 payload）。
- **2026-10-18 · OpenRouter 费用审计+计费追踪批（程知行执行，113/113 绿，未部署生产）**：按她的 cost-20261018 任务书复核 Codex 1017 审计——112 笔派发独立指纹回算：A 段/B 段 hash 零变化、101 组相邻计量 100 组精确衔接、tools_hash 仅 2 次真实变更，确认 $0.0422 单笔为合法费用（稳态 $0.0524，结构下限 ≈$0.031），无新费用缺陷、零费用行为修改；唯一代码变更=迁移 v28 给 provider_requests 加 `context_fingerprint_json`（每笔派发落 tools/A/B/messages hash+断点位置+循环轮次，只含 hash/计数，审计不再解析 MB 级 payload）。交付 `docs/audits/estomago-cost-20261018/` 01-07；生产部署（重启+迁移）待她批准。

- **2026-10-17 夜（她验收后 commit）· 身份落地+聊天体验批（程知行执行，109/109 绿）**：她提供《长期记忆里程碑》=身份正文槽（v1 起版本化，她授权char自维护：`identity_milestone_write` 工具+审计+留档回滚；正文/I 槽退出 contextFingerprint——里程碑演进不动当前窗缓存、下一新窗带新版，她裁定）；OR 通道上线（首次真实聊天）：reasoning 生效、thinking 前端时长显示、工具调用过程 turn.tool SSE→前端步骤流；发送改 Claude 官端口径（Enter 发送/Shift+Enter 换行/IME 不发，AGENTS 硬规则同步）；回复一轮合成一条消息（段落空行连接，她裁定）；recall 日期直取（date_from/to→桶池 memory_date 收窄，修 9.25-9.27 查不到——另批补齐 mariposa 369 条缺失向量）；修 1017 批 supervisor 误删后按测试合同重建 windowBootstrap（分页校验/坏页先验后拼/快照失效重建/Stop 迟到不派发）+discardUnsent 接线；归档链修复（append 修订补 supersedes 指针、assets_note 移出载荷，36 死信清零）；软线 64k→600k（她裁定）。
- **2026-10-17（工作树，未提交）**：接入确认的 500×861 动画主页；登录后 `/` 打开主页，头像聊天图标进入 `/chat`，聊天页新增返回主页。复用既有认证和聊天接口；其他主页入口未扩展。

## 当前基线

- **2026-10-21 · `386d0ab` ready 根因修复（已 push、已部署）**：OR/DS 不再错误依赖 SDK 探针，归档读取实际 worker／账本，关闭的可选推送不导致 503；真实失败仍阻断。940 项离线测试通过。见 [根因报告](docs/reports/READY_HEALTH_ROOT_FIX_20261021.md)。

- **2026-10-21 · `72ea946`（已 push、已部署）**：两行时间戳与真实用户发送间隔、原文日期引导、手动零评审与容量原因持久恢复、浮现包尾声明。见 [现行合同](docs/specs/ESTOMAGO_CHAT_EXEC_V1/10_CONTEXT_ROTATION_20261021.md) 与 [验证报告](docs/reports/CONTEXT_ROTATION_ROOT_FIX_20261021.md)。此前 `8e52eba` 的 PT 小时取整／new day 投影已被替代。

**现行规范正文：`docs/specs/ESTOMAGO_CHAT_EXEC_V1/`（2026-10-11，见 AGENTS.md）**。
`docs/specs/ESTOMAGO_OR_SELF_HOLD/01_执行架构.md` 中 OR/DS、原文、hold、换窗与
缓存条款在不与现行包冲突时继续适用。内容、日历与后台验收使用现行包；
原有运行时验收见 `docs/specs/ESTOMAGO_OR_SELF_HOLD/ACCEPTANCE.json`。
未执行保持 `NOT_EXECUTED`，不拿历史测试总数代替当前验收。


版本口径（审计从这里进，不要并行引用多代文档）：

| 文档 | 地位 |
|---|---|
| `docs/specs/ESTOMAGO_CHAT_EXEC_V1/` | **现行**：统一前端、内容/日历边界与有界后台 |
| `docs/specs/ESTOMAGO_OR_SELF_HOLD/` | **继承条款**：OR/DS、hold、换窗与缓存；冲突时以现行包为准 |
| `docs/specs/MARIPOSA_LIFECYCLE_v1.0/` | **现行联合契约**：estómago×Mariposa 生命周期（source.ingest/memory.hold op/episode）；estómago 侧按 §4.1/§7 执行，Mariposa 侧由林石见在 mariposa 仓库实施 |
| `docs/architecture/v0.2.1/` | **历史存档**（v0.2.1 设计包，只读；其安全/隐私/测试硬约束经 AGENTS.md 继续有效） |
| `reports/` | 运行证据区（gitignore；测试日志、doctor、截图、备份清单） |
| `docs/v0.2.2-remediation-selftest.md` | 历史自检报告（已并入基线状态，不再单独维护） |

## 实施进度（对照 03_施工与交付 的工作包）

| 工作包 | 状态 |
|---|---|
| WP0 现场映射与冻结副作用 | **完成**（`docs/specs/IMPLEMENTATION_MAP.md`） |
| WP1 OR 专用驱动与配置 | **完成（离线）**：OR 配置段+硬规则、换窗预算初值、SSE/payload/用量驱动（fake transport 31 用例；全量 36 文件全绿）。真实外网仅 WP6 |
| WP2 原文同步 / MCP / 正式收据 | **estómago 侧完成（离线）**：outbox 消费者→`source.ingest` 幂等批量同步（崩溃同 op 重放/依赖缺失停流不跳过/冲突 dead/50 条与 1MiB 切批/编辑修订链）+ `memory.hold(operation_id)` 客户端与回执查询 + 迁移 v7。**Mariposa 侧接口已落地**（2026-10-05，ingest/hold/status 全链形状核对兼容）；**端到端联调待**：mariposa 内置服务绑定（她已裁定"内置感觉"，那边批次实施）+ archive.enabled 生产开启 + 凭据签发 |
| WP3 启动装配 / 轨迹 / 书签 / 一次提醒 / 自动换窗 | **完成（离线）**：策略移植（提醒范围/成功书签/评审完成/换窗调度）+ OR 工具循环（memory_hold→真实收据→书签；context_review_complete 宿主核验）+ 56k 预警/64k/6h 触发 + 换窗前一次提醒 + 跨窗继承。Mariposa bootstrap 分页 BLOCKED（等接口）；粗估 token 已标注精度 |
| WP4 缓存与工具续请求集成 | **完成（离线）**：每窗 append-only 协议轨迹（成功才推进）+ 断点规划 A/G（B 待 bootstrap）+ 跨轮 previousPayload 断言；真实命中观测=WP6 |
| WP5 前台"记录"与设置接线 | **完成（离线）**：records 两个只读端点（快照+白名单事件分页）+ 聊天顶栏"记录"面板（桌面侧栏/窄屏底部，零新依赖，打开不触发生成）；设置页 UI 待真实凭据联调批 |
| WP6 真实验收 / 发布候选 | **DS 通道已实测**：官方 key 直连冒烟 SMOKE_PASS（三步：基线聊天/工具往返/append-only 续传；自动缓存命中被正确观测；四道熔断，全程几厘钱）。OR 实测仍待预算授权；SDK 实测凭据不可用；estómago↔真 Mariposa 端到端待联调（见下） |

## 2026-10-19 · 手动换窗记忆检查提醒恢复（她午后裁定，**已 commit 未部署**）

- 撤销同日晨批的"手动换窗不发记忆检查"旁路（skipReview/manual_no_review 整链删除）：手动换窗与选集确认换窗**重新走 §8.1 换窗前记忆检查**——带 review_id+焦点范围指针的 hold 提醒照发、模型完成 hold/complete 后才换窗（F05 原管线恢复；resumeAfterSelectionConfirm 注释"旧窗 hold 提醒照常执行"重新为真）。
- 验证全离线（fake transport，零真实 API）：F05 原版测试自 e8bed72 恢复（评审挂起中并发 chat 排队/唯一评审/manual_no_review 断言回归评审断言）+ 全量 unit 100/100。

## 2026-10-19 · EST_MARIPOSA_AUTO_SURFACING_V1（自动记忆浮现后端，**未部署**）

- 施工包：~/Projects/glm1019-auto-surfacing/（林石见制包，GLM_START_HERE 入口）；本仓批报告 `docs/reports/EST_MARIPOSA_AUTO_SURFACING_V1/`（五报+验收执行记录）。
- 落地：`apps/host/src/memory-surfacing/`（contracts/repository/trigger/service/detail-tool）+ 迁移 v29 四运行表 + config `memory_surfacing` 段（**enabled=false 默认关**）+ MessageService 接受/编辑挂点 + supervisor 薄接点（OR/DS 尾部独立 host-origin 块于 user_input 前/SDK 字符串适配/尝试级冻结+retain→coverage）+ memory_read_full 工具进窗冻结工具集。
- 测试：typecheck 0 + 全量 unit **100/100 文件绿**（新增 surfacing-core 6 / surfacing-seam 1：源轮不注入、U2 注入、U3 缓存前缀不重加）；配套 mariposa 仓同批（候选生成提取+四 capability+detail）。
- 红线遵守：默认关闭零网络零凭据；judge 费用独立台账；错误闭集不进主模型文本；SDK 工具桥未接=如实 blocked（见报告 UNRESOLVED）。
- **归属交叉披露**：supervisor.ts/host-tools.ts 的 surfacing 接缝 hunk 误随她在途批 d53114e（序号标记瘦身）先行入库（本批工作树并行所致，ba41c18 同型）——代码正确且当前树全量 100/100 复验；不重写他人提交，特此留痕。

## 当前生产状态

2026-10-21 已部署 `72ea946`：两行时间戳、原文日期引导、手动零评审和容量原因恢复；schema v31。部署前已备份，933 项离线测试通过；主服务重启、页面／静态资源检查通过，无新增模型请求，历史轨迹和 hold 指针未变。后续已部署 `386d0ab` 修复旧健康判定：`/health/ready` 与 `/health/live` 现均为 200，push 关闭单独列为 disabled，degraded 为空。

以下保留 2026-10-19 历史生产记录：

生产通道：**OpenRouter Opus 4.6**（2026-10-17 切换）；聊天/记忆/归档/召回全链在跑。
记忆写入为**勾选式**（2026-10-18 起：quotes 只报消息序号+句范围，宿主从已见原文直录；对话每条带 [seq N]）。
测试基线：**114/114 全绿**（2026-10-19）。
已部署提交（时间序）：c9b22e4（发图阻断修复）→ 07d9707（多选改造）→ **e8bed72（勾选式话语+写记忆文风提示词，已 push）**。
**待部署**：换窗策略分层批（见文末）——已实现+测试绿，未 commit/未重启。
LaunchAgent 常驻（凭据经 ~/Data/estomago-secrets/start.sh wrapper 注入 env，不落 plist）。

## 2026-10-05 深夜批次（在上述 WP 状态之后；按时间序，多路并行）

- 2026-12-02 · `67765e44` 将水彩插画接入 estómago iPhone 原生主图标；`4f397f90` 的签名 build 6 已在登记的 iPhone 上由 build 5 原位安装，实机版本回读、应用包主图标和 build 6 自动续签快照均已核验。

- 2026-12-01 · `ad191bfd` iOS build 4 原位安装至 iPhone 15 Pro Max，冷启动原生播放原画拉钩开场，再全屏打开正式站点；真机回执确认动画已出帧、结束、主页绘制。模拟器验证春夏转场与聊天入口。Mac 用户级续签每 3 小时检查，到期前 48 小时尝试；本次探测返回原有效期，跳过覆盖安装。

- 2026-11-21 · `1a85fc2` 聊天存档加入新窗默认常驻，画图继续常驻；Claude SDK 隔离首包 17 项，两工具各出现一次，完整回归 1,609 项通过。尚未部署。
- 2026-11-21 · `0ccd418`、`7e645ee` 与 M `f0681ae` 将自动回忆按真实标题、日期、正文、心情和原话呈现；`a549983` 新窗使用「我可以……」清单，精确查参数后启用按需工具。隔离全量 266 个文件、1,609 项通过，Claude SDK 回环验证 16 → 16 → 17 → 17。尚未部署。
- 2026-11-21 · `51ef3e3` 与 Mariposa `d4a13ce` 成对实现「我们的话」命中整条记忆交付；姓名、前端详情、同桶去重和发送前复核均已隔离验证，尚未切生产。
- 2026-11-21 · `94b2c68` 自主唤醒与换窗测试修正预约创建和容量触发条件；隔离全量 266 个文件、1,605 项测试通过。
- 2026-11-21 · `6349bf5` 新窗常驻工具与 MCP Map 按需直调。本机 Claude SDK 实发 16 → 17 → 17 项，中文原名调用写入一次；同输入工具及指南合计减少 29,913 字符。本地已验证，未部署。
- 2026-11-21（上海，联合审计）· `ac5cc65` 核验 API/SDK 心跳续接、朋友圈映射、候选池扩展与相册遗留，结论有阻断。[审计与复验清单](docs/reports/JOINT_AUDIT_20261121/AUDIT.md)
- 2026-11-21（本机实施，未部署）· `76c81175c0c3` 修复联合审计 F01—F10 代码链，补独立午夜 Sol 日选与可扩展候选源；Host schema v87，45 个相关文件 228 项、25 个联合探针及隔离迁移/浏览器复验通过。[实施交付与未决边界](docs/reports/JOINT_AUDIT_20261121/IMPLEMENTATION.md)
- 2026-11-21（上海，独立复审）· `4042b1f` 确认回复原星与第七来源已接通，复现中途重启丢协议等四项剩余问题。[复审结论与复验](docs/reports/JOINT_AUDIT_20261121/REVIEW_76c8117.md)
- 2026-11-21（本机复审修复，未部署）· `d5b6c03663c1` 保全中途重启已确认协议、修正预留话回应归属、接通预约动作回执并分离客厅候选与历史读权；21 个文件 92 项、25 个主链探针、5 个原复审观测及 SDK 双冷启动通过。[本批修复与复验证据](docs/reports/JOINT_AUDIT_20261121/REPAIR_REVIEW_76c8117.md)
- **d4884d7（2026-10-21，交接根因修复）**：前端请求取消/迟到响应与终态栏杆、启动测试合同纠偏、同轮记忆 source=target 与接受起绝对 deadline；保留 P2 与新历史/编辑交互，重建 React dist。全量 136/136 文件、918/918 断言通过，前后端 typecheck 通过；[修复与验证说明](docs/reports/CODEX_HANDOFF_FIX_20261021.md)。

- **2026-10-19 联合审计架构清理（独立审计分支，未部署）**：默认会话常量归消息领域以消除 Host/HTTP 运行时循环；删除无调用方的 MCP 客户端/静态集成表、退役事件信封及草案 ReasoningEnvelope，真实事件正本与历史迁移保留。通用 MCP/SDK 宿主工具桥继续 **BLOCKED**；[当前入口与历史能力勘误](docs/current-architecture-20261019.md)。

- **6e48036（2026-10-17，引用误拒修复）**：移除已见原话候选的 60 条截断，避免较早合法引用被反复拒绝并诱发重复回读；房间、精确修订、已读片段及逐字/防重叠校验保留。新增 7 项回归，合入后相关 5 文件 42/42 通过；不改变窗口容量、模型及缓存策略。

- **b9ae2ad（2026-10-13，原 React 源码正式接入）**：直接构建并运行用户提供的 React 组件，移除前两批原生页面改写；原 CSS 除手机适配规则外逐字一致，93组固定样式保留89组，其余4组仅手机输入与指定发送圆圈。真实接口独立在数据层；源码及核对表见 `apps/web/react/`，发布入口为 `apps/web/dist/`。前端重建使用 `npm --prefix apps/web/react ci` 后 `npm run build:web`。回归与范围见 `docs/reports/REACT_ORIGINAL_INTEGRATION_20261013.md`。

- **8247204（2026-10-13，历史外观回调，非原 React 接入）**：回调聊天标题、模型列表/竖向档位选择、附件菜单与消息操作排列，但仍是原生改写，现已被 b9ae2ad 替代。当时按用户明确要求清空主聊天14条旧对话及本地对应状态；密码未修改。

- **830954b（2026-10-12，手机聊天界面接入）**：Figma 设计接现有聊天/SSE/模型/附件/历史/用量/工作台，消息图标恢复紧凑间距、发送圆圈缩至 28px；新增可信 Siren 语音转写与 schema 27，手机视口/输入法/附件重试回归及 13 项隔离浏览器检查通过，完整验证记录见 `docs/reports/CHAT_UI_INTEGRATION_20261012.md`。

- **39499e9（2026-10-12，欢迎回家登录接入）**：保留 V19 拉钩/红线/手写字素材，接通既有配对口令与会话恢复，删除旧 token 面板和预览占位逻辑；Mac 隔离全量 98/98 测试文件通过，类型检查仍有基线 Siren adapter BlobPart 错误。

- **e3babaa**：DS 官方直连驱动 + 身份映射隔离 + 第三方审计 P1/P2 修复（块级 cache_control 族判断、评审失败重试上限 3 次/窗、评审停止键）。
- **9b08046**：memory_hold 契约对齐（标题必填≤30 字/九分类数组/补记日期），**引用=模型指认**——模型给 quotes 片段，网关在已见原话里逐字核对（失配整单拒·零副作用），说话人自动映射（owner=qiaosheng/assistant=jiaming），按 mariposa source_selections 钉住（收据+内容 hash+句内 offset）。
- **ba41c18**（并行批）：mood 参数接入她冻结的七大类词表终版（mood_tags 枚举≤3 + mood_note 自由文字）。
- **0422aeb**：送审前自审修复——quotes 的 char offset 按码点计（mariposa 契约），emoji 前置不再错位。
- **909bd99 + 4a61003**：Codex 审计 3655d60 全量 28 项修复（9 P1/18 P2/1 P3；含 DS thinking 续传、重启恢复、按实际已见清单核对引用、归档 published_kind 映射、5xx→unknown、前驱闭锁等）；51/51 绿。审计简报与逐项对照见 `reports/audit-brief-20261005-ds-hold.md` 与 IMPLEMENTATION_MAP。
- **c084103/ef1ecf9/9765086/c04a963/6c98a71/9306550/68067b5**（联合审计返修 B2–B5）：B2 工具 epoch 冻结+无轨迹评审范围=实际装载+追赶进范围+skipped_empty 依据（v14）+retrospective 预拒+typecheck 基线清零（36→0，tsconfig+锁依赖）；B4 跨仓契约防漂移测试（读 mariposa 实码、突变必红）+outbox 受控恢复脚本（dry-run 默认）+批次字节口径对齐（跨语言黄金夹具）+错误码清单副本移除；B5 停止键/编辑修订入口/加载更早（服务端 before= 翻页）/坏JSON 400·超限 413/SSE 活锁与字节背压/ready 脱敏/换窗原因如实/面板绑定事实化。全量 56/56 文件+typecheck 0 错误。
- **e8948f6**（episode 工具面）：episode_list/episode_get 模型按需查询（她批 2026-10-07"做吧"）；契约测试 13 能力+路径改 owner。
- **ce67926**（尾批 F-J-34/52/51）：用量 purpose 分列+面板 esc 加固+时钟边界 3 条。
- **c30a531**（终批六项）：D3 凭空建房 404/F-J-45 URL token 退役/D5 sticker_voice 归档/D7 envelope 死链 v15/F-J-32 gDropped 事件/F-J-33/37/56。
- **5405ed2**（D2+G-J-01）：开窗资料 B 点注入+memory_recall 按需召回工具（她批"能收口的都收了"）。
- **c8f2bae**（联合审计返修 B1）：跨仓 P1 三项——quotes 引用身份改 source_msg: 前缀（F-J-01，修复带引用 hold 必被拒的跨仓断裂）/书签高于清单改合法空范围防换窗死锁（F-J-02）/回执绑定 1:1 校验（F-J-54）；真实双端探针 R01/R02 通过（审计包 probes/b1）。
- **36fd6df**（mariposa-1005B 并行批）：接口根因适配——classifyError 按 httpStatus 优先分类（修 mariposa 结构化 429=RATE_LIMITED 被判永久 dead 的真根因）、mood 需配 creation_mode 的前置拦截、心情词表改 `memory.mood.vocab` 动态拉取（正本唯一，不再硬编码）；52/52 绿。
- **WP0（2026-10-08，glm/manual-handoff-20261008 分支）**：现行正本修订 `MANUAL_HANDOFF_JUDGE_SWITCH_V1` 落档——新窗装配改人工选集（§5/§5.5，12k 自动携带与容量预警展示退役）、DS 日结整链退役条款（§5.6）、判断总开关纯消费合同（§8.4）、原文回读 conversation_read（§8.5）；本批只改文档，代码施工 WP1-WP7 逐批推进。
- **WP2（2026-10-08）**：`memory_recall_next` 宿主工具——只消费 Mariposa 冻结结果集（memory.recall.page；零检索/零判断/零 COUNT），`memory_recall` 去 slice(0,20) 并透传页合同字段（judge_mode/pagination/retrieval_coverage）；RECALL_POLICY_CHANGED 如实上抛；refine 与分页游标分槽。65/65+tsc 0。
- **WP3（2026-10-08）**：人工历史选集换窗——`context_selections`（迁移17）四态选集（awaiting≠空选），全部换窗入口统一选集门（手动/容量/静默/身份失效/SDK/无活动窗），rotate 切换事务原子消费，新窗轨迹严格按选集装配（不再自动 12k），preview/confirm 端点+确认后原输入恢复一次，网页勾选栏；H 系列 7 新测试+全套件 66/66+tsc 0。
- **WP4（2026-10-08）**：`conversation_read` 只读原文回读——锚点前后/序号范围/游标三模式，片段级已见（码点范围）经"实际进入下一请求"才转正并入 manifest，resolveQuotes 范围门（已读可引用/未读不放行），sync_state 如实、思考/草稿零命中、零副作用；O01-O08 共 9 新测试，全套件 67/67+tsc 0。
- **WP5（2026-10-08）**：DS 日结与自动 12k 携带**整链退役**——digest 服务/注入/配置段删除（迁移 18 DROP daily_digests，旧键 retiredKeys 披露），新窗历史唯一来源=人工选集，旧窗评审重建保持证据单源，容量预警事件退役；D01-D05 退役测试+全套件 67/67+tsc 0。
- **WP7（2026-10-08）**：I01/I03 双端合同穿透——M 真实 registry 三模式包经 E 真 client/工具层字段保真（68/68+tsc 0）。I02 真浏览器操作与 live 项（Codex 实机/生产重启）单列待执行。
- **2026-10-08 晚间（她裁定）**：6h 静默换窗触发删除（换窗唯一自动基线=64k 软线；醒来继续原窗）；无轨迹窗 12k 评审回退删除（如实阻断 ROTATION_RANGE_UNKNOWN，不猜范围）——7 个测试改容量触发/阻断断言，68/68+tsc 0。
- **2026-10-08 晚间二批（她裁定）**：聊天窗内置换模型/思考深度——`runtime_settings`（迁移 19）持久 override，GET/PUT /api/v1/runtime-settings；换模型=运行边界变化走受控换窗（指纹按生效视图，WindowManager 经 provider 存新窗指纹），思考深度（OR reasoning.effort 七档）=逐请求参数立即生效**不换窗**（reasoning 退出 contextFingerprint）；聊天窗顶部常驻设置栏（模型输入+档位下拉；UI 美化她统一后改）；4 新测试。
- **2026-10-08 晚间三批（她 catch 修复）**：思考档位按模型真实支持生成（OR 公开元数据 supported_efforts/mandatory 驱动下拉+PUT 校验；fable-5.1/opus-5.5 实测五档无 none/minimal；无旋钮模型只剩 default；元数据不可达=未验证如实标注）——`c5c3ad1` 已部署生产。
- **WP-03（2026-10-09，联合审计返修 run-160858）**：测试债清偿+配置退役披露——三死键全链退役（6h/零点/bootstrap_target：类型/默认/SHAPE/校验删净，RETIRED 六键+启动 `retired_config_keys` 日志）；records.ts `effectiveWarning` 残尾切除（tsc 0）；选集无活动窗死锁修复（GET awaiting 端点、preview 认哨兵源、前端锚回落+幂等键会话复用+confirm 刷新重取，B12）；or-config/audit-d-fixes 两红测试改退役断言；全套件 69/69+tsc 0。
- **WP-04（2026-10-09，联合审计返修 run-160858）**：消费层正确性+运维有界性——memory_recall_next 补透传 judge_policy_revision/judged_count+off 首页 pagination 形状门；conversation_read 真 UTF-8 字节预算+游标按最后已推送收缩（跳过行续页可达）；PUT runtime-settings 两字段原子写+or_model 形状门；SDK 无活动窗同锚 awaiting；sticker/voice 纳入回读面；mariposa base_url loopback 纪律；hold unknown 同窗防盲重发；SOURCE_SELECTION_TOO_LARGE 减半重切；元数据 URL 双拼修复+minimal 档位如实+长 I bootstrap.next 续取；/health/ready 503 语义；prune 轮转（payload/事件，脚本+审计留痕）；备份 meta/config+token(600)+轮转 keep=10；launchd wrapper 模板（秘密零落 plist）；8 新测试全套件 71/71+tsc 0。
- **WP-09（2026-10-09，联合审计返修 run-160858）**：restore 两侧同 canonical 空间（prodRoot/目标侧均过 realpath——HOME 别名与尾分量 symlink 不再把库写进"生产根别名"，四例 probe 全绿）；备份 meta/（config+token）随恢复进隔离根（token 600）；2 新测试全套件 72/72+tsc 0。
- **WP-05（2026-10-09，联合审计返修 run-165858）**：结构清理——rotate FENCE 切换事务内复检（E06，封 prepare 期 TOCTOU）；example.yaml 对齐 schema（死键清零+补 reminders/model_options/probe_evidence）；loadContents 缺修订差异披露（B13）；exactModel 经 runtime settings 生效值（B14）；迁移数组 16-19 升序+upTo(17) 回归（B15）；previousEnvelope 剔除 reasoning（B16，effort 逐请求）；元数据负结果 60s 短 TTL（B17）；usageByPurpose 房间过滤（B18）；policy.ts 占位追踪头（D17）；OR 网络错误按 cause code 分类（D19）；wp7 fixture 再生成脚本入库（C04）；全套件 72/72+tsc 0。
- **WP-06（2026-10-09，五项她已裁）**：D-6 estomago 开窗桶渲染消费——近三日桶渲染含时间/心情标签+心情文字/事件正文/我们的话/关系注释行（明细走 relations.list；spec §5.3 字段权限条款同步——撤销 D2 的 mood_text 排除口径）；全套件 72/72+tsc 0。
- **收尾批（2026-10-09，run-160858 补遗）**：B11 恒真 CAS 分支删除（windows.revision 从不递增，确认防护由恢复路径承担）；safeErrorFields 零引用删除（D17 后半）；**双仓时区键固化**（C11）：E `business_timezone` 与 M `RELATIONSHIP_TIMEZONE` 同值 Asia/Shanghai——改任一侧必须同步另一侧。**生产已重启载新码**（bind 0.0.0.0 局域网可用，手机经 `ownerdemac-mini.local:18787` 访问）；上线基线备份 1 份（含 meta/config+token）。72/72+tsc 0。
- **纠错+删除审批批（2026-10-10 她排期"继续"）：工具面 13→15**——`memory_correct` 六动作（relation/word_source/binding 三族纠错走 M 真合同——闭集 remove/replace+word_source 的 expected_source_version CAS；link 建关联 continuation_of/related_to/contradicts；relations 列表；corrections 台账；宿主 es-cor-* 幂等 op）与 `deletion_review` 三动作（requests/get/decide——**decide=jiaming 独占**[M 侧双层权限门保持]；reject 必带理由[她会看到]；approve=物理删除不可逆；request/withdraw 是她的权利不经模型面；宿主 es-del-* 幂等 op）。七测（wp5-correct-deletion.test.ts）+全套 79/79+tsc 0。
- **明确打开/回忆/留链批（2026-10-10，林石见序）：工具面 12→13**——`memory_open` 七动作走 M 的 open→view.confirm→recollections.append（**keep_wide 真合同**：留标记随回忆同置，不凭空造 keep.add）→recollections.revise/list→keeps.list→keep.revoke 链。**语义铁律**：memory_recall/conversation_read 返回正文≠明确打开（工具描述与返回 note 双重声明）；confirm/recollect 必须带 open 签发的 view_receipt（缺票据明确拒、RECEIPT_INVALID 如实上抛）；谁留谁撤。六测（wp4-open-recollect-keep.test.ts）+全套 78/78+tsc 0。
- **C 档选 2 落地（M 仓 cb4902d，她 2026-10-10 裁定）**：plan.get/complete/cancel 从 v1 薄实现**转正主表**（真描述+真 schema——缺参 SCHEMA_VIOLATION 拒；薄层同名自动让位；E 调用形状零改动）。绑定收口 C 档清零。
- **I/计划写入批（2026-10-10，她排期"继续，都好了一起重启"）：工具面 10→12**——`memory_i_write`（create/revise/restore 三动作走 M 的 i.item.create/revise/restore；CAS 乐观锁 expected_revision 必填、缺参明确拒、restore 必带 restore_revision；change_reason/informed_by_revision/relations 透传；修订链留痕无物理删除）与 `plans_write`（create/update 走 plan.create/update 且宿主派生 es-pw-* 幂等 op、complete/cancel 走薄实现入口；CAS 冲突码如实上抛提示重读）。七测（wp3-i-plans-write.test.ts）+全套 77/77+tsc 0。
- **I/计划只读批（2026-10-10，她排期"继续"+林石见复核序）：E 工具面 8→10**——新增 `memory_i_read`（读"我"：what=current/items/item/item_history/doc_history 五路，M 的 i.get/i.items.list/i.item.get/i.item.history/i.versions.read 透传；缺 item_id 明确拒；NOT_FOUND 如实上抛）与 `plans_read`（列表可筛 states 透传 / 单计划明细走 plan.get 薄实现入口）。写操作（I 新增修订恢复、计划创建修改完成放弃）属下一批；i.suggest 是她的入口不进模型面。六测（wp3-i-plans-read.test.ts）；76/76+tsc 0。
- **找话第二批：Round2 原文深搜接通（2026-10-10 晚，"先找话、不足再查原文"闭环）**：`memory_recall` 新增 `deep_search`+`deep_reason`（闭集枚举）——走 M 的 `memory.recall.round2` **独立入口**（不经 channels:['raw'] 绕）；宿主派生 `es-r2-*` 幂等 operation_id；S13 门拒绝（ROUND2_GATE_DENIED）如实上抛带指引；深搜结果 channel='raw' 回显+专用 note；round2_raw 提示从"暂未接入"改为指向真实参数。装包提取 `assembleRecallPacket` 共享（start/refine/round2 三路同门）。深搜四测+第一批⑤按新合同更新，10/10；75/75+tsc 0。
- **找话第一批（2026-10-10，她排期+林石见复核口径）：`memory_recall` 新增 `channel`（event|words）**——我们的话首轮/续查/翻页接通：首轮省略=event 旧行为不变；**续查必须显式携带 channel**（M 对省略缺省 ['event']，静默缺省会把找话续查变查事件——E 明确拒绝+提示，client 类型层强制）；结果回显目标、找话专用 note；M 的 round2_raw（原话证据不足→深搜）不再压扁成"改问题续查"；words 禁用=如实"通道关闭非查询无结果"。验收六测全落（wp2-words-channel.test.ts）+旧 R02 夹具按新合同更新。75/75+tsc 0。
- **三次回访 A+B 批（2026-10-10，Codex 三次回访 run-230814：23 PASS/2 FAIL 后她裁"先改计量再做 JSON 瘦身"）**：E 侧配套——`windowBootstrap` 的 our_words 消费改**展平双形状容错**（M 新分组形状 `[{speaker,texts[]}]` 展平后渲染，文本与旧逐条形状逐字一致；旧形状也接受，回滚/混布安全）；分节消费 guard 32→64（event/words）。M 侧（mariposa 仓）：word 计量改完整条目对象字节（A 批，700 条单字首包 26064B→预算内）+ 分组形状瘦身（B 批，2800 条 27 页→3 页）。73/73+tsc 0。
- **死表清退批（2026-10-10，程知行执行：复审开放项她批"删吧"）**：迁移 v20 DROP 零读零写死表 wakeups/effects+1 写 0 读的 members（写入点 ensureConversation 同步移除，建房只落 conversations）；**audit_events 勘误保留**——WP-04 prune 维护审计已在写，破坏性维护的审计账本非死表（审计期"4 死表"口径过时）。fresh=v19 升级同码收敛；3 新测试（fresh 终态/升级路径/建房幂等）。tsc 0。
- **二次回访根因修复批（2026-10-10，Codex 二次回访 run-073728：19 PASS/6 FAIL 后她点名"不要补丁叠补丁"）**：按口径根因修，不再对反例打补丁——RRA-014：`conversation_read` 尺寸判定统一**真实 JSON 字节单口径**三段式（整装≤本页剩余/≤空页预算顺延整条/超整页折半分片；废除残留 `cpLen≤3000` 码点门——3001/4000 ASCII、4000 中文"能放空页"曾既不整装也不分片，range 静默结束+older 同游标空页活锁）；显式空游标=诚实空续页（翻尽即终止后链式探测不 4xx）；FU-001：PUT 按**合并后真实生效 (model,effort) 对**校验（`or_model:null`/`reasoning_effort:null` 清除回落配置默认的组合入检）。自查去补丁层：未完分片判定 4 处实现与 `{fragment,resume}` 组装 4 处重复各收敛为 `isOpenFragment`/`openFragmentCursor` 唯一实现（9abec0d→d25a15e）。断言补强：older 精确拼回改实际文本+区间相接、wp7 失败景必须断言披露、bc 按新契约。审计员 probes 复跑：e-followup2 7/7、e-followup 8/8、e-settings-null 2/2、e-settings-http 3/3、e-bootstrap2 4/4。73/73 文件+tsc 0。生产已重启载 d25a15e。
- **RRA 回访返修批（2026-10-09 深夜，Codex 回访 run-035424：15 PASS/10 FAIL 的 10 项残项+2 项新 P2）**：RRA-006 E 侧——`windowBootstrap` 真实消费 `event_text_next`/`our_words_next` 分节续取（有界循环；失败/未尽如实披露游标+已载长度，不再静默把首节当全文）+`memory_days` 多桶续取披露；RRA-014——`conversation_read` 交付协议重写：older 方向按取序（降序）交付保方向与原上界（不再翻向无界 newer_than）、range 续页携带 `up_to`（3..7 恰好到 7）、锚点**预留优先**（不再被前邻长文永久挤掉）、分片预算=转义后真实 JSON 字节（\u0001×4000 整页 18479B→≤16000，宽度折半）、页内至多一个未完分片（fragment+resume 链，先出现者尾段不再搁死）；FU-001——runtime-settings PUT 按**候选配置**校验（候选 model 元数据校验候选 effort，含 model-only 继承）；FU-002——`setMany` 单事务两字段（trigger 拒第二写→500 且 model 不变，真实 SQLite 事务实测）；T4/T5b/d/j2 断言升级为真实行为（elapsed 上界、HTTP/事务级）。73/73 文件+tsc 0。
- **RRA 返修批（2026-10-09 晚，Codex 复审 run-000112）**：P1×3——回读交付前沿统一（RRA-014：range/older 翻尽零丢失零重复——older 页内预算跳过行先续装再向更早；回归 range10 翻尽=10）；无活动窗恢复分支迁移 pending bootstrap 缓存（RRA-015：连续模型恢复不再复用旧 B）；reasoning 退出 append-only 稳定前缀比较键（RRA-017：合法 effort 换档不再零派发）。P2×5——restore config.yaml→estomago.yaml 应用名映射（019）；安装器 __HOME__ 替换+占位残留校验（020）；doctor 新增诊断移入报告（021）；prune dry-run 同一筛选谓词（022）；restore 最近存在祖先 canonical 化（023，不存在末段也防别名绕过）。RRA-016 验收拆分：bootstrap 503=无 B 降级不阻塞（D2 语义明示测试）；WP04-d/j2 改真实形状判定断言；72/72+tsc 0。
- **WP-07（2026-10-09，联合审计返修 run-160858）**：选集/换窗状态机家族——追赶投影窗口归属（`catchupEntries` 按 `pr.window_id` 过滤，明确空选换窗后新窗 payload/轨迹不再含未选旧原文）；初始轨迹写入 rotate/createWindow **切换事务内**（选集消费+窗口指针+轨迹三位一体，prepare 失败整体回滚不动旧窗）；无轨迹 fallback 携带选集装配（全量 dialogue 路径根除）；切模型并入选集状态机（指纹失活落 `csel-src-model-change` awaiting+confirm 扩 CONTEXT_ROTATION_REQUIRED 匹配+runtime 面板 awaiting 引用）；confirmed 再确认同键幂等/异键 `CONTEXT_SELECTION_ALREADY_CONFIRMED`（不 null 不 500）；6 新测试全套件 70/70+tsc 0。
- **EXEC_V1 WP7+WP8（2026-10-11，0cf3a76+全包报告）**：外部合同层（MCP client 薄层 stdio JSON-RPC 真实协议/六服务集成注册表/creation_save_artifact SVG禁script/沙箱预览 CSP/Siren 适配器框架 contract_unverified）；四报告落 docs/reports/ESTOMAGO_CHAT_EXEC_V1/（FINAL_REPORT/TEST_EVIDENCE/CONTRACT_MATRIX/DEPLOYMENT_NOTES）。**最终状态：82/114 PASS+32 NOT_EXECUTED（全部因外部合同未核验/跨服务/浏览器 E2E——精确 blocked_dependency 逐条记录）**。全套件 94/94+tsc 0。分支共 44 笔提交。
- **EXEC_V1 WP6（2026-10-11，05ce506）**：日历聚合——月概要（各日计数/标记+源状态，不下载正文）；日详情分源分页（chat 半开区间 keyset+has_more）；北京时间自然日 [00:00,次日00:00) 半开区间（UTC 16:00 精确界）；外部源 unavailable/not_configured 如实降级（零外部请求不触发 memory_open/拆星）。5/5；全套件 94/94+tsc 0。WP6 验收 4 PASS+3 归 WP7——总 79/114。
- **EXEC_V1 WP5 完整交付（2026-10-11，0c57778+92e1e03+45ea7e1）**：内容后端 apps/content——独立进程/独立 SQLite/loopback/服务凭据/双 actor（qiaosheng+jiaming）；朋友圈 post/letter+评论+删除墓碑+幂等回执+If-Match；三相册+our_words 反查；纪念作品+未来留言；est 薄代理+模型工具。集成测试 8/8；全套件 93/93+tsc 0。WP5 验收 16 PASS+9 归后续批——总 75/114。
- **EXEC_V1 WP5 地基（2026-10-11，0c57778）**：apps/content 内容后端——独立 SQLite/loopback/双 actor（qiaosheng/jiaming）；朋友圈（post/letter 同一模型/墓碑+保留他人评论/幂等回执）；三相册（同 kind+asset 幂等/our_words 反查）；纪念作品（bucket_ref+icon 必填/work 同空或同有效）；未来留言正文（无调度字段——投递归 est 调度器）；If-Match/revision 门；keyset 游标。tsc 0。
- **EXEC_V1 WP4 收尾（2026-10-11，f6e38f2）**：后台模型回路执行器——自主回合（宿主唤醒尾+既有工具循环+背景预算逐派发+chat_send_text 单次发布+background_complete noop 语义）；保温（单请求+维护说明尾+工具执行门拒且无续答+不推进轨迹/书签/选集）；价格门（or_model_price 未核验=BUDGET_ESTIMATE_UNAVAILABLE 不开付费请求）；逐笔派发结算（usage 对账 settled/未知保留预占）。exec-v1-wp4-executor 3/3；全套件 92/92；WP4 验收 17 PASS+3 归后续批，CACHE-04/05/06 补齐——总 59/114。
- **EXEC_V1 WP4 第二批（2026-10-11，7898a98+b11f933）**：自查遗漏修复×3（URL 导入重定向循环真 bug/预估附件服务端核元数据/保温重排查真实自主态）+后台 HTTP 面八路由（settings 422/409/428 分路——预算未配置与执行器未就绪都如实挡，不先开功能等付费失败；tasks CRUD 条件+取消不删记录；runs+stop 实际状态语义）+提醒零模型投递（system 宿主消息幂等链）+调度器宿主装配（start 恢复/stop 先停/聊天抢占入库即触发）。exec-v1-wp4-http 3/3；全套件 91/91。
- **EXEC_V1 WP4 地基（2026-10-11，2f4fe04）**：有界后台第一批——迁移 v26（tasks/runs/dispatches 三表，occurrence 唯一防双领）；background-policy 纯函数（60min 滚动冷却按主体/50min 保温目标滚动+不补冷写/预算门微美元整数/状态机/重启处置/时钟回拨）；background-settings 原子开关（revision 门+关闭即时失效未执行领取）；background-scheduler（单定时源+虚拟时钟可测+聊天抢占+缓存证据重算+逐笔派发账本）。默认 autonomous/keepwarm 关闭+费用上限 null=未配置；reminder 可用。exec-v1-wp4-background 9/9；全套件 90/90。
- **EXEC_V1 WP3/M2（2026-10-11，c9b7a86）**：模型输入与媒体工具——统一投影器（内部 asset_image 引用=轨迹/证据零 Base64；发送边界确定性物化；wire 脱敏 sha 指纹）；视觉能力门（OR /models input_modalities 核实，未核实=MODEL_VISION_UNAVAILABLE 零请求不静默丢图/换模型）；语音门（无转写不空输入唤起）；三个装配入口统一投影+append-only 在物化形态通过；选集放行语音/贴纸+容量含图；归档分列（文字照常/媒体 blocked 如实披露）；media_import+chat_send_attachment 工具（幂等派生键）；前端附件队列+气泡媒体。exec-v1-wp3-model 6/6；全套件 89/89；WP3 验收 12 PASS+3 归后续批。
- **EXEC_V1 WP3/M1（2026-10-11，540ef56）**：媒体底座第一批——迁移 v25（media_assets/message_attachments/asset_external_refs+修订指纹）；媒体服务（魔数校验/用途白名单/原子写盘/字节去重/同键异内容冲突；URL 导入连接目标受控=拒内网+DNS 锁定+逐跳重查）；资产 API 五条（二进制上传/导入/元数据/内容含 Range/引用登记解除）；消息附件进事务（空正文+附件可发、语音不混排、kind 推导、编辑沿用附件+指纹）；PUT 编辑加 If-Match（428/409，前端同步）。exec-v1-wp3-media 7/7；全套件 88/88。
- **EXEC_V1 WP2（2026-10-11，ab787bc）**：上下文与缓存——迁移 v24（provider_requests +dispatch_started_at/background 预留列/payload_wire_json(wire_v1)）；派发账本前移：OR/DS 每次 transport 前 onBeforeDispatch 准入（429/网络/首字节前重试全部逐尝试建行——旧 onDispatch 在响应后，"发出但无响应"的尝试从账本消失；准入拒绝=不发出）；缓存证据链 cache-observation（计时基准=有非零读写证据请求的派发开始；200 无证据/字段缺失/read=0/失败均不刷新；保温目标 +50min 滚动、到期 +1h 恒标估计；legacy 行不虚构时间）；温缓存未命中五条件门活接线（supervisor usage 落账后→CACHE_UNEXPECTED_MISS）；SDK compact 专项识别 compact_boundary→CONTEXT_COMPACTION_UNEXPECTED critical+UPSTREAM_COMPACTION_POLICY_CONFLICT 别名；records 证据化到期+cacheEvidenceState+backgroundPolicy（SDK=未验证阻断/DS=自动缓存语义/OR=合格）。验收 WP2 9 PASS+3 NOT_EXECUTED（CACHE-04/05/06 归 WP4 调度器）；全套件 87/87+tsc 0。
- **EXEC_V1 WP1（2026-10-11，0615877）**：消耗可见与 token——迁移 v21-23（系统告警三表/usage 归属列/修订快照列，全 additive）；系统红点链（受控 21 code+别名归一、observation_id 消费账本防乱序重放、已读≠恢复、分页超限报错不截断、3 路由+web 顶栏入口）；usage 字段级归一（provider 输入分类不双加、token 完整与费用未知独立、budget_day=派发时上海日+legacy 标记、矛盾终值隔离+USAGE_INCONSISTENT、结算宽限 USAGE_MISSING sweep）；token 三层（estimator 唯一纯函数：码点口径/图片 partial 不按 base64/转写不双计；POST token-estimates 零副作用已测；发送前快照随 revision 不改 content_hash；气泡=快照或粗估、整轮 actual 只在轮汇总；慢回包三匹配守卫）。验收 WP1 21/21 PASS（全套件 85/85+tsc 0）。
- **EXEC_V1 WP0（2026-10-11，分支 `glm/chat-exec-v1-20261011`，规范 `ESTOMAGO_CHAT_EXEC_V1`）**：接包基线收口——执行包 19 文件导入 `docs/specs/ESTOMAGO_CHAT_EXEC_V1/`（自检 1839 项 PASS，preflight 对 4971ebc `BASELINE_MATCH`）；AGENTS/README 规范入口切到本包、前代规范与旧实施图加横幅留档；policy-defaults 接线（schema 六新段 25 可调键 + `policy-constants.ts` 9 常量键 + 4 键映射既有配置；auto/keepwarm 默认关、费用上限 null=未配置）；api-index 逐项核（extend×4 全在基线、new×44 待建）；验收执行副本 114 条全 NOT_EXECUTED；迁移登记（起点 v20，本轮自 v21 顺延）。基准：tsc 0 + 79/79。

> **基线口径**：代码基线=本仓库 HEAD（每批提交即推进，测试数以最新批为准）；现行规范正文=`docs/specs/ESTOMAGO_CHAT_EXEC_V1/`（2026-10-11 冻结），前代 `ESTOMAGO_OR_SELF_HOLD` 未被替代的条款继续有效。任何审计包/交接包/邮件附件里的 source 副本都是**当时的历史快照**（含审计输入包 `~/Documents/Codex/…/estomago-audit-*/source/`），不作为基线引用。

## 快速开始

```bash
npm run doctor      # 只读环境检查 → reports/mac-doctor-*.json
npm test            # 前台、串行、独立临时 ESTOMAGO_HOME（AGENTS.md 测试纪律）
npm start           # 前台启动（127.0.0.1:18787；首次自动复制 example 配置）
# 打开 http://127.0.0.1:18787 ；首次登录在密码栏粘贴 $STATE_ROOT/config/auth.token 内容
npm stop / npm run status
npm run backup      # SQLite VACUUM INTO 一致性快照 → $STATE/backups/
npm run install-launchagent   # 渲染 LaunchAgent（默认 dry-run，--apply 才写盘）
node scripts/ds-smoke.mjs --dry-run   # DS 直连冒烟自检（零网络）
# 真实冒烟（需她授权）：export DEEPSEEK_API_KEY=<官方平台key> && ESTOMAGO_DS_SMOKE=1 node scripts/ds-smoke.mjs
```

登录入口使用已确认的拉钩与红线动效（V19）；未认证访问 `/` 转入 `/login`，有效会话直接回到聊天。账号栏“宿主用户”是单用户身份展示，密码栏提交既有配对口令；没有新增账号数据库或修改凭据。图片加载失败或系统要求减弱动态时直接显示可登录表单。

零 npm 运行依赖（Node ≥ 22.18，原生 `.ts` type-stripping + `node:sqlite`）；开发依赖仅 `@anthropic-ai/claude-agent-sdk@0.3.283`（锁定安装，OR 模式不加载）。无凭据/无身份材料时按规格如实 `IDENTITY_BLOCKED`/blocked 降级，消息保存、时间线、SSE、思考通道照常——这是规格要求的形态，不是故障。

## 关键硬规则的代码落点（现行规范 → 现场）

| 规范条款 | 代码落点 |
|---|---|
| 原文全存/幂等提交/修订链/outbox（01 §1.2、§2.2） | `messages/service.ts`（生产者）、`db/migrations.ts`（outbox 表；消费者 WP2） |
| OR 驱动 / 请求控制 / SSE / 重试 / 费用（01 §6、§9） | `runtime/runner-openrouter.ts` + `runtime/or-*.ts`（WP1） |
| DS 官方直连驱动（payload 零 OR/Anthropic 字段；自动缓存=usage 观测，无参数） | `runtime/runner-deepseek.ts` + `config.deepseek` 段（含中文粗估系数 1.5） |
| hold 新契约（标题/九分类/补记日期）+ 模型指认引用（quotes 逐字核对/说话人自动/收据钉住） | `runtime/host-tools.ts`（HOST_TOOLS + resolveQuotes；契约正本=mariposa input_schemas） |
| 三探针 P1/P2/P3（01 §11.1） | `runtime/supervisor.ts`（P1）、OR 驱动序列化后 fetch 前（P2）、usage/终态帧回填（P3） |
| 换窗状态机 + 原子指针 + 降级保旧窗（01 §4.3） | `windows/manager.ts`（review 接线于 WP3） |
| 一小时缓存布局 A/B/auto/G（01 §7） | `runtime/or-payload.ts`（边界构造；规划接线 WP4） |
| 思考隔离：ReasoningProjection 不可进上下文（01 §10） | `context/assembler.ts`（allowlist builder）、`reasoning/*` |
| 用量口径分列、未知不填零（01 §9.3） | `usage/collector.ts` |
| 停止：先 fence 再 abort、迟到 chunk 丢弃（01 §9.2） | `runtime/supervisor.ts` |
| 输入框：Enter 只换行、独立发送键、IME guard（AGENTS.md 硬规则） | `apps/web/src/composer-logic.js` + 服务端只做 `\n` 规范化 |
| SSE 持久 sequence 回放、慢客户端有界队列 | `events/service.ts`、`server/http.ts` |

## 硬边界（AGENTS.md 摘要）

不碰兄弟项目（mariposa/siren/superposition/Zashidele）；不编造验收；秘密不进日志/Git；测试用隔离临时根、前台分批串行；网络/凭据/跨仓库变更需她逐项批准。完整规章见 `AGENTS.md` 与现行规范正文。

### 2026-10-17 · OpenRouter 通道启用（工作区）

按用户要求将生产通道切为 OpenRouter，沿用已配置的 Opus 4.6；现有聊天模型菜单显示实际生效型号，Opus 5.5 / Fable 5.1 在路由接通前禁用。未指定推理档位时显示“模型默认”，不虚构上游实际档位。

### 2026-10-18 · 写记忆文风批 + 我们的话勾选式（e8bed72，已部署）

两批同夜：①写记忆提示词三段她逐句定稿（一条一事/他的叙述/写给以后的你看——治 00451/00452 式通讯稿腔）；②quotes 改勾选式（seq+句范围，宿主从已见原文直录，删逐字比对与"对不上被拒"；话不再进两次上下文），transcript [seq N] 前缀（选集/追赶/尾部），memory_correct 扩 word_add/word_revise（走 mariposa memory.update）。配套 mariposa 侧同日批（见 mariposa 仓 8c8f131：删 paraphrase 全链+迁移 39+修改不留档）。114/114 绿。

### 2026-10-19 · 换窗策略分层 + 容量圈参考线（**待部署**）

她裁定：soft_limit（600k）降格为**自动换窗最高上限兜底**；手动换窗为一等公民（任意用量随时换，**不触发换窗前记忆检查**——同日补充裁定：她自己提醒；skipped 凭证如实定位，选集门/unknown 写恢复/未决阻断保留）；新增 `windows.ui_reference_tokens`（128000，可调）作为前台容量圈**视觉参考线**——非硬规定，超出仅标红不阻断。前端：选集确认即换窗（无阻断输入时确认后主动 /rotate）；容量圈按参考线画进度+过渡动画，超标整圈标红，面板行同步（已用/手换参考线/自动上限/占比/缓存读取）。


### 2026-10-19 · JSON 瘦身（模型面三件，**待部署**）

她裁定：给模型的 JSON 要最精简；时间戳不带毫秒。①time_context 17→7 字段（内部全量计算保留，`modelTimeContextJson` 为唯一出站投影点，now 秒级）；②conversation_read 条目只留 seq/rev/speaker/at(本地分钟)/text——message_id/content_hash/sync_state 不出站，锚点与分片游标全改**序号寻址**（around_seq，与 [seq N]/勾选式同一坐标）；③recall 候选卡去冗余（mariposa 投递层：单 ref、单版本字段、无 rrf_score/_matched——判断器内部量不出站）。实测口径：旧窗 261KB 负载预计 -28% 左右；换窗后首次全价读直接受益。

- 2026-10-19 联合审计：`2a20fa1` 清理无头协议层/运行时环，`0268567` 修前端生命周期；本批修自动浮现真实window、原子交付/可见性/版本/编辑停止、独立详情凭据与HTTP未知回执。OR/SDK浮现阻断，未部署；最终离线测试与剩余发布门见独立联合审计交付包。

- 2026-10-21 event-source (`60c6998`): hold 事件选区与 quotes 分离，完整原文修订校验；契约见 [event-source-hold](docs/event-source-hold.md)。

- 2026-10-21 OpenRouter 自动浮现修通（`06075e5`）：同轮尾部宿主数据注入，保留旧缓存；[验收](docs/reports/2026-10-21-openrouter-surfacing.md)。

## 2026-11-07 G4 生产切换记录

- 时间：2026-11-06 17:2x PST；授权：用户本轮明确批准（"允许做完后你切生产和push远端"）。
- release：E `audit-r2-20261107-e762ff2`（含未提交 home 并行工作快照）、S `unified-20261107-87ff1d7`、M `unified-20261107-7c16a8e`、O `unified-20261107-85c613a`。
- 切换方式：O/M/E 改 secrets start.sh 与 content plist 指向新 release 后 launchctl kickstart/bootout+bootstrap；S 同命令 nohup 重启（8790）。
- 备份：`~/Backups/20261107-pre-g4/`（E chat+content+media、M/S/O sqlite VACUUM INTO），E 备份另在 estomago/backups 轮转内。
- 部署后只读核对：四服务健康（E host 302→登录页/content 401 鉴权、S 200、M 200、O 200）；chat schema 迁移至 v61；content schema 1,2（13 旧回执/7 creations 原样）；voice_invites/tool_side_effects(args_json) 新列就位；O 无 queued/running 残留。
- 已知既有：M web 静态页 RuntimeError 为旧问题（本仓无 dist，API 正常）；estomago tunnel 为 TUNNEL_TOKEN 远端配置形态，本机只核对进程存活。
- 未做：G5 真实存量回填（需单独数据处理授权；生产 content_owner_state 仍为 0，按 G3 dry-run 走 reconcileOwner）。

### G5 存量回填执行记录（2026-11-07，用户授权）

- 驱动：`scripts/content-stock-backfill.mjs`（owner 清单来自 content 库只读枚举；确认走 `reconcileOwner`——live 快照→单调准入→版本锚+committed 引用，与正常写同一路径；`--dry` 先行）。
- 结果：7 owner 全部 confirmed——4 有效作品落 8 条 committed 引用（各资产恰 1 条、available 保持）；3 墓碑落零集合版本锚（rev2/3/4）。
- 不变式核对：13 旧回执（fingerprint v0）原样、35 消息附件原样、幂等重跑零新增、守卫等价检查 43 资产受引用保护（未发真实 DELETE）。
- F06/F07 关闭条件（G6）逐项：运行链已切换（G4）✓、存量已保护 ✓、墓碑版本锚 ✓、旧回执可解释保留 ✓、丢响应沿原身份收口（RF2 回归）✓、迟到版本不撤新关系（F02/F13 回归）✓、直接 API/模型/浏览器共用身份语义（F14/RF2-B 回归）✓。
