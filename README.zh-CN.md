# AccessForge

**从无障碍问题到经过验证的 Pull Request。**

[English](README.md) · [架构](docs/architecture/overview.md) · [威胁模型](docs/security/threat-model.md) · [阿里云部署](docs/deployment/alibaba-cloud.md) · [Benchmark 方法](docs/benchmark/methodology.md)

AccessForge 是一个自主无障碍修复 Agent。它使用真实浏览器重现用户任务，将交互轨迹、DOM、视觉和源码证据融合起来，生成最小修复，在隔离预览中重新执行原任务，并且只在人类批准后创建草稿 Pull Request。

> AccessForge 是工程辅助工具，不是“无障碍认证”或法律合规服务。自动检查与 Agent 证据不能单独证明 WCAG 符合性，最终仍需有资质的人类评审和真实用户测试。

## 仓库内容

| 目录 | 职责 |
| --- | --- |
| `apps/web` | Next.js 任务、证据、Diff 和审批控制台 |
| `apps/api` | FastAPI 状态机、持久化、SSE 进度与安全门禁 |
| `packages/contracts` | 共享 TypeScript 契约 |
| `packages/scanner` | 有安全边界的 Playwright + axe JSON 扫描 CLI |
| `benchmark/checkout` | 可重复的修复前、修复后、视觉回归被拒三个状态 |
| `infra` | 本地容器与阿里云 FC3 Terraform |

默认 API 使用确定性 Demo Adapter：展示探索、故意失败的第一次补丁、Validator 拒绝与回滚、更安全的 `:focus-visible` 修复、四层验证和人工审批，但不会写入外部仓库。真实浏览器、模型、仓库、Preview、对象存储和 GitHub Adapter 必须显式开启；配置缺失时会失败关闭。

## 快速开始

需要 Node.js 20.19+、Corepack/pnpm、Python 3.11+ 与 [uv](https://docs.astral.sh/uv/)。浏览器测试还需要 Chromium。

```bash
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env
cp apps/web/.env.example apps/web/.env.local

# 启动 web 前二选一：
# 1) 仅本地/测试：在 apps/web/.env.local 设 ACCESSFORGE_AUTH_DISABLED=true；
# 2) 分别设置 32+ byte 的 ACCESSFORGE_CONSOLE_ACCESS_TOKEN 与
#    ACCESSFORGE_SESSION_SECRET。

# 终端 1：API
uv sync --project apps/api --extra dev --extra artifacts --extra postgres
pnpm --filter @accessforge/scanner build
pnpm dev:api

# 终端 2：控制台与 benchmark
pnpm dev
```

访问：

- 控制台：`http://localhost:3000`
- API 文档：`http://localhost:8000/docs`
- Benchmark：`http://127.0.0.1:4173/?mode=before`

控制台不会因密钥留空而静默关闭认证；在未配置两个独立密钥、也未显式开启上述开发逃生口时，受保护路由会失败关闭（返回 503/配置错误）。

也可以在修改 `.env` 中所有 `change-me` 值、并独立生成 32+ byte 的 `ACCESSFORGE_CONSOLE_ACCESS_TOKEN` 与 `ACCESSFORGE_SESSION_SECRET` 后运行 `docker compose up --build`，启动 web、API、PostgreSQL 和私有 MinIO。Compose 只面向本地开发，不是可直接公开的生产拓扑。

Live 容器构建时默认使用 `NEXT_PUBLIC_API_URL=/api/accessforge`，浏览器请求先经过同源 Next.js 服务端代理，bearer 不会进入浏览器；服务端专用的 `API_INTERNAL_URL` 指向 API。只有明确构建纯前端内置 Demo 时才将前者设为空；公开绝对 API URL 会绕过该保护，不能用于生产。`NEXT_PUBLIC_` 值会编译进浏览器 bundle，仅在容器运行时修改不生效，必须重新构建 web 镜像。

控制台认证默认失败关闭：两个密钥必须独立且均不少于 32 UTF-8 bytes，Session TTL 范围为 300–28800 秒。`ACCESSFORGE_AUTH_DISABLED=true` 只是本地/测试逃生口；`ACCESSFORGE_ENVIRONMENT=production` 会拒绝它。AccessForge 环境声明优先于 `NODE_ENV`，因此不能仅凭 Next.js 是否为 production build 判定安全模式。

## 三分钟演示

1. 在 `before` 状态展示 Tab 无法到达地址编辑按钮、弹窗焦点不受控。
2. 输入：“让结账流程仅用键盘也能完成；不要改变视觉设计；创建 PR，但不要合并。”
3. 展示 Explore → Detect → Diagnose 和 Evidence Pack。
4. 展示第一次错误补丁移除可见焦点，被 Validator 拒绝并回滚。
5. 切换到 `after`，重放 Tab / Shift+Tab / Escape；展示代码、无障碍、任务和视觉验证通过。
6. 人工查看 Diff 与证据后批准，只创建草稿 PR；系统没有 merge 操作。

完整分镜见 [演示脚本](docs/demo-script.md)。

## Scanner 与 Benchmark

```bash
pnpm scanner -- https://example.com --pretty

# 访问本地 benchmark 必须显式允许私网；不要对不可信输入开启：
pnpm scanner -- http://127.0.0.1:4173/?mode=before \
  --allow-private-network --artifact-root ./artifacts/scanner --json before.json --pretty

pnpm --filter @accessforge/benchmark-checkout exec playwright install chromium
pnpm benchmark
```

Scanner 默认拒绝非 HTTP(S)、URL 内嵌凭据和非公网目标，并限制重定向、超时、DOM、页面高度与 artifact 大小。供 Planner 使用的 DOM 摘要最多含 100 个交互元素且绝不读取表单 value；axe HTML 片段会先掩码敏感属性。截图和可见文本仍可能包含个人数据。生产环境还必须使用出站防火墙/代理和隔离容器。

Benchmark 覆盖八个稳定契约：键盘可达、modal 焦点进入/循环/恢复、表单标签、非颜色唯一错误、明确按钮名、标题顺序、动态状态通知和视觉回归拒绝。仓库不预填虚假的评测数字；指标定义见 [方法文档](docs/benchmark/methodology.md)。

## 验证

```bash
pnpm check       # 所有 JS/TS 工作区
pnpm check:api   # Python ruff + pytest + mypy
pnpm check:all   # 两者
pnpm --filter @accessforge/scanner test:browser # Scanner Chromium 集成契约
pnpm benchmark   # 独立的 Chromium E2E
```

## 生产部署与关键边界

参考部署使用 Alibaba Cloud Function Compute 3.0 自定义容器、同地域 ACR Enterprise、RDS PostgreSQL、私有 OSS 和 SLS。Terraform 是可执行配置，不代表资源已经实际创建；部署前必须阅读 [阿里云指南](docs/deployment/alibaba-cloud.md)、检查费用并审核 `terraform plan`。

- `ACCESSFORGE_ENVIRONMENT=production`
- `ACCESSFORGE_AUTO_CREATE_SCHEMA=false`，发布时单独运行 Alembic
- `ACCESSFORGE_ALLOW_PRIVATE_NETWORKS=false`
- `ACCESSFORGE_EXECUTION_MODE=request`；参考 FC 的 mission budget 为 840 秒、平台硬超时为 900 秒
- CORS 使用精确来源，禁止 `*`
- `ACCESSFORGE_API_BEARER_TOKEN` 与 `ACCESSFORGE_ARTIFACT_BEARER_TOKEN` 均使用 32+ 位高熵服务端密钥，禁止使用 `NEXT_PUBLIC_` 暴露给浏览器
- 真实模式的外部 Preview 服务必须配置无凭据 HTTPS `ACCESSFORGE_PREVIEW_WEBHOOK_URL`、精确 host allowlist 和独立高熵 `ACCESSFORGE_PREVIEW_WEBHOOK_TOKEN`；该 token 只能留在 API 服务端
- `ACCESSFORGE_REPOSITORY_TRUSTED_LOCAL=false`；只有单租户且明确可信的本地仓库才可显式开启
- 仅在独立的持久化真实任务拓扑中，使用同 workspace、同地域的 Model Studio OpenAI-compatible URL 和短期/受限密钥；FC Terraform Demo 不接收或注入这些凭证
- OSS 保持 private；证据只经 API 与同源服务端代理鉴权后有界流式读取，浏览器不接收 OSS URL 或签名
- 外部写操作需要任务授权、四层验证通过和持久化人工批准
- 只创建 draft PR，不自动修改生产、不 force-push、不自动合并

内置 LocalGit 会运行目标仓库自己的 npm scripts，只适用于持久化计算环境中显式启用的单租户可信仓库。子进程必须使用最小化、已清洗的环境，绝不能继承 Qwen、GitHub、Preview webhook、OSS、数据库、阿里云或控制面 bearer 凭证。FC 临时文件系统无法跨“start → 人审 → create-PR”保留 staged branch，因此 Terraform 会拒绝 `demo_mode=false`；当前 FC 参考栈明确只支持确定性云 Demo。

## 第一版限制

- 主要支持 React/Next.js、GitHub、Chrome/Chromium 和键盘用户流程。
- 只覆盖常见表单、弹窗、焦点、结构、动态通知和视觉回归问题。
- 源码映射和 Preview 依赖目标仓库的构建信息。
- 模型输出具有不确定性，验证门禁降低风险但不能保证零错误。
- DNS 校验不能替代 deny-by-default 的生产出站网络策略。
- 不提供合规认证，也不声称通过自动化即可满足所有 WCAG 或法律要求。

贡献前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 和 [SECURITY.md](SECURITY.md)。项目使用 [Apache-2.0](LICENSE) 许可证。
