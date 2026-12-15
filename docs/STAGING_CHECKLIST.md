# 投研台预发布验收

Nuxt 是带账号和 PostgreSQL 的版本，仓库根目录是独立的静态版本。先用独立 HTTPS 域名和临时数据库验证 Nuxt，**不要用生产数据库或真实研究笔记运行测试**。本手册是待执行的预发布验收，不代表已连接生产身份服务或行情源。

## 1. 在临时 PostgreSQL 16 上跑构建与回归

在仓库根目录执行。使用 Node.js 24 和 OpenSSL；先在当前 shell 设置 `DATABASE_URL`（本机一次性、仅为测试新建的空数据库，可创建角色的管理连接）。隔离测试会写入固定测试行，因此需要全新的库。命令只在测试中使用管理连接，部署运行时不要复用。

```bash
set -e
: "${DATABASE_URL:?请先指定一次性测试库}"
node --test research-review.test.mjs research/event-study.test.mjs
cd apps/web
npm ci
export DB_APP_ROLE=touyantai_app NUXT_TELEMETRY_DISABLED=1
npm run db:migrate
npm run db:migrate # 验证同一测试库可重跑迁移
npm run db:contract
npm run db:research-input
npm run db:route-auth
npm run db:integration # 在测试库创建运行角色
npm run db:route-positive
npm run build
npm run db:oidc-http
```

HTTP 测试运行构建后的 Nitro，使用真实 PostgreSQL 和临时 HTTPS 测试发行方。它不能替代实际浏览器与目标发行方的握手验证。

## 2. 用目标身份服务在独立 HTTPS 环境验收

- 按[研究日志 API 与浏览器登录配置](RESEARCH_LOG_API.md)配置目标发行方，精确登记回调。由迁移角色更新表结构，应用用无超管、无 `BYPASSRLS` 的受限角色；密钥只通过部署环境注入。多副本共用同一会话密钥。
- 用两个不同浏览器配置文件和两个允许使用此应用的测试账号。A 登录，新建一条带来源链接、披露日、反证条件和复核日的样例，刷新、重新登录后确认内容与日期不变；编辑复核信息，检查来源信息未改变。B 登录后应看不到 A 的条目。
- 退出后重载，确认应用不显示旧会话的研究日志。发行方可能仍有登录状态，这是应用退出而不是身份服务全局退出。会话过期时确认旧日志隐藏、未保存的表单可手工复制，不会在换账号后自动提交。
- A 下载 JSON，确认只含已保存日志，披露日期和来源未丢失；B 下载的文件不应包含 A 的条目。会话过期后再点击导出，不应生成文件。导出不是数据库备份，不支持恢复导入。
- 首次预发布可以只开浏览器登录，不配置 `RESEARCH_OIDC_AUDIENCE` 和 `RESEARCH_OIDC_JWKS_URL`。如果还需要 Bearer API，再单独验证目标发行方确实签发本 API 接受的 RFC 9068 access token，并且同一用户通过两种方式访问的是同一份日志；不要用邮箱强行合并主体。
- 从测试备份恢复到新的测试库，再验证 A、B 的隔离和披露字段。002 是新增字段：应用降级可以保留新列，不要为了降级先删列。若更换 issuer 或 client，先确认主体标识是否变化，不按邮箱合并数据。

## 3. 给真实数据接入设门槛

合成演示只能证明计算口径。接行情前要求可使用的点时披露来源、许可明确的行情数据和独立版本化的交易所日历。不能从某只股票有报价的日期倒推交易日：若预定测量日停牌或缺数据，应明确排除，不要改为下一个有报价的交易日。保留数据、日历版本和排除原因；只有合成数据时不发布真实收益结论。
