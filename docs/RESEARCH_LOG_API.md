# 研究日志服务端切片

## 目标

将当前浏览器 `localStorage` 研究日志迁移为用户隔离的 canonical server state，同时保留离线回退。服务端不接受匿名跨用户读取，也不把演示数据写入生产表。

## 数据模型

### `research_entries`

- `user_id`：认证用户标识
- `id`：客户端稳定 ID，唯一约束为 `(user_id, id)`
- `code`：证券代码，可为空
- `title`：公告/研究标题
- `event_type`：标准化事件类型
- `source`：来源名称
- `url`：原文 URL
- `thesis`：用户观点
- `risk`：用户风险记录
- `evidence_kind`：`manual`（手工未核验）、`demo`（演示）、`unknown`（未知，旧记录默认）
- `published_at`：披露日（可空，日历日期，不包含时刻）
- `follow_up_date`：复核日期，可为空
- `created_at`、`updated_at`：服务端时间戳

### `action_state`

- `user_id`
- `action_id`：`news:<announcement-id>` 或 `log:<research-id>`
- `completed_at`：完成时间，可为空
- 唯一约束为 `(user_id, action_id)`

## API 契约（第一版）

- `GET /api/research/logs`：按 `created_at DESC` 返回当前用户日志
- `POST /api/research/logs`：幂等创建；重复 `id` 返回现有记录
- `PATCH /api/research/logs/:id`：只允许更新 `thesis`、`risk`、`followUpDate`
- 创建时要求非空标题、事件类型、来源名和绝对 HTTP(S) 原文链接；不接受带用户名或密码的链接。
- 复核日期必须是实际存在的 `YYYY-MM-DD` 日历日期；传 `null` 清空日期。观点与反证条件传 `null` 清空为字符串。
- 输入有误返回 HTTP 400 和 `INVALID_REQUEST`，字段错误带 `data.field`。仅校验链接格式，不代表核验过链接内容。
- `DELETE /api/research/logs/:id`：删除当前用户自己的记录
- `GET /api/research/actions`：返回当前用户未完成行动
- `POST /api/research/actions/:id/complete`：写入完成时间

日志响应保留 `source`、`publishedAt`、`evidenceKind`、`url`；服务端错误使用稳定的 `code`，不把数据库错误原文返回给客户端。

## 旧版 localStorage 日志迁移（未实现）

下面是后续设计，当前 Nuxt 不读旧版浏览器日志、不静默上传，也不自动重放请求。

1. 登录后请求服务端日志。
2. 若服务端为空且本地存在日志，展示“导入本机研究日志”按钮，不静默上传。
3. 导入使用原 `id`，逐条幂等 `POST`，成功后记录迁移版本。
4. 迁移失败保留本地数据，并显示失败条数与重试入口。
5. 服务端可用后，新的写入以服务端为准；离线时继续写本地队列，恢复后按 `id` 重放。

## 原始实现计划与后续工作

1. PostgreSQL SQL schema 与迁移/回滚脚本（已实现，不依赖 Drizzle）。
2. 认证中间件和 `user_id` 注入，拒绝匿名跨用户访问。
3. Nuxt Nitro CRUD 路由与契约测试。
4. 前端 repository 层：server-first、localStorage fallback、一次性导入。
5. canonical state 稳定后，再接提醒 worker，避免提醒读取过时的浏览器状态。

## 实际请求鉴权

Nuxt 的 `/api/research/*` 现在验证 `Authorization: Bearer <access_token>`；
不接受 ID token、客户端用户 ID 或代填身份请求头。健康检查与公开公告路由不受此鉴权影响。

启动 Nitro 前设置：

| 变量 | 说明 |
| --- | --- |
| `RESEARCH_OIDC_ISSUER` | 受信任发行方的 HTTPS issuer，必须与 `iss` 精确一致 |
| `RESEARCH_OIDC_AUDIENCE` | 投研 API 的资源标识，不要复用前端 OIDC client ID |
| `RESEARCH_OIDC_JWKS_URL` | 该发行方发布签名公钥的 HTTPS URL |
| `DATABASE_URL` | PostgreSQL 运行连接串。生产环境应使用无超管、无 BYPASSRLS 的运行角色 |
| `DB_APP_ROLE` | 如需在每个事务用 SET LOCAL ROLE 切换到受限角色则设置；否则由连接用户直接承担此角色 |

当前适配范围是 RFC 9068 风格的 JWT access token：显式 `at+jwt` 类型、RS256 签名、
本 API audience、有效期及必需声明。不支持 opaque token、其他算法或只签发普通 ID token 的配置。
发行方必须只向允许使用投研 API 的人类登录客户端授予该 audience；
不要为同一 audience 开放 client-credentials 或不受信任的客户端。
应用身份使用 `JSON.stringify([iss, sub])`，更换 issuer 需显式迁移既有用户映射。
缺失或无效凭据为 401；认证配置不完整或公钥服务不可用时为 503，不执行数据库写入。

HTTP 集成测试使用临时 HTTPS 公钥服务和真实 PostgreSQL，不依赖第三方账号。
迁移并授予运行角色权限后，在 `apps/web` 执行 `npm run build && npm run db:oidc-http`；
测试需要 OpenSSL 生成本次测试的 TLS 证书。下面另述浏览器登录。

## 浏览器登录（Nuxt）

仅在配置下列变量后启用。保留现有 Bearer API 客户端，浏览器不保存发行方令牌，也不把旧版浏览器日志自动上传。

| 变量 | 说明 |
| --- | --- |
| `RESEARCH_WEB_ORIGIN` | Nuxt 的固定 HTTPS 外部 Origin，例如 `https://research.example.com`，无尾部斜杠 |
| `RESEARCH_WEB_OIDC_CLIENT_ID` | 组织授权的 OIDC confidential client |
| `RESEARCH_WEB_OIDC_CLIENT_SECRET` | 该客户端的密钥；令牌接口使用 client_secret_basic |
| `RESEARCH_WEB_SESSION_KEY` | 随机 32 字节，使用无填充 base64url；所有副本一致，轮换会使旧会话失效 |

在 `RESEARCH_OIDC_ISSUER` 对应的发行方为此客户端精确登记
`<RESEARCH_WEB_ORIGIN>/api/auth/callback`，要求 HTTPS Discovery、Authorization Code、
S256 PKCE 和 RS256 签名 ID Token。发行方管理员应限制哪些用户能登录这个客户端。
应用仍使用发行方和 `sub` 隔离数据。若 issuer 使用 pairwise subject，同一用户在不同客户端的 `sub` 可能不同，
不要按邮箱自动合并账户。Cookie 只保存加密的流程状态或主体，用 HttpOnly/Secure，写操作校验 Origin。
登录会话最长 30 分钟且不超过 ID Token 有效期。不自动刷新，也不执行发行方全局退出。
本地退出清浏览器 Cookie；若需要逐会话撤销，应改用服务器端会话状态。请部署在独立 HTTPS Origin。

登录后的页面支持新建、编辑复核内容和确认删除。新建失败保留当前表单和请求 ID，
重试不会因一次不确定的响应重复创建；重复 ID 仍以服务端已保存的版本为准。
草稿不写入浏览器持久存储。已有记录仅修改研究假设、反证条件和复核日期，不能改写来源。

### 证据来源与升级

部署前运行 `npm run db:migrate`（依次应用 001、002）。旧记录得到 `unknown` 和空披露日期，
不会根据来源名或域名被自动提升为官方证据。新建请求可提交 `publishedAt`（本地披露日，`YYYY-MM-DD`）和
`evidenceKind`。手工填写日期是用户陈述，而不是已核验的披露时间。演示样例不能作为正式研究证据。
常规编辑不能改写披露日或证据类别；没有服务端核验功能时，API 不接受 `official`。
002 的回滚会丢失这两列的内容；降级应用时可以保留新列。

提交时如果会话返回 401，页面隐藏原账号的日志，提供一次手工复制未确认保存内容的机会。
这段文字只保留在当前页面内存中；离开页面、刷新、开始登录或手动清除都会丢弃，
不会存入浏览器持久存储，也不会替任何账号自动恢复或补交。

### 手动导出

登录后点「导出 JSON」，浏览器下载当前账号已保存的日志。导出重新读取服务器，不含未保存草稿、会话令牌、账号标识或行动状态。文件可能包含私人研究内容，请自行保管；暂不支持导入。

`GET /api/research/export` 复用研究 API 的认证与 PostgreSQL 行隔离；格式为 `{ "schemaVersion": 1, "entries": [...] }`，响应不允许缓存。
