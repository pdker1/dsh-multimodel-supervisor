# F05e 最终交付与验收指南

本项目是 DeepSeek Harness `0.2.2-rc.5` 的原生插件，Node.js >= 24.9.0。开发分支按 F01–F05e 阶梯 PR 交付；以下验证区分**源码/SDK/压缩包测试**和**完整宿主/真实模型端到端测试**。已通过的前者不自动证明后者。

## 1. 离线可复现包验收

在本仓库最终阶段分支的克隆目录，使用可信且已准备好依赖的环境，确认 Node 版本（至少 24.9.0）。首次 `npm ci` 需要依赖来源和联网范围获确认；已有完整缓存时可以使用下方离线模式，不执行依赖安装脚本，也不要求 API Key。

```powershell
node --version
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run check
npm test
npm run verify:bundle
```

`verify:bundle` 从实际 `npm pack` 压缩包检查精确文件白名单、manifest、bundle patch、host/client exports；解包后用真实 SDK 环境加载插件、调用 ping/status/plan、卸载，并用真实 React SSR 验证打包的客户端模块。它不会启动完整宿主，不会调用模型 API，也不会安装全局软件。输出 JSON 中 `fullDshHost` 与 `realModelApi` 明确为 `not_run`，返回实际 archive 路径与完整性 sha512。每次在 `.acceptance/bundle-*` 保留独立压缩包与解包产物，目录由 Git 忽略；这些是可检查的本地证据。

## 2. 已安装可信宿主的隔离安装与卸载

参考 [官方 Bundle 与安装教程](https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/publish)。下列脚本要求你已经具备受信任的 DSH `0.2.2-rc.5` CLI、pnpm 和所需离线缓存。不要为运行脚本自动授权未知联网、遥测、本机权限或版本例外，不要将 API 密钥写入仓库或命令日志。如果缓存不够，停止并单独确认依赖来源和请求范围。

```powershell
# 将路径替换成 verify:bundle 输出的实际 archive 路径
$bundle = 'C:\path\to\dsh-multimodel-supervisor-0.1.0.tgz'
pwsh -NoProfile -File scripts/verify-profile.ps1 -BundlePath $bundle
```

该脚本创建唯一隔离 `DSH_HOME`，使用固定 `web` profile；调用实际 CLI dump、add、dump、remove、dump，核查 profile manifest 和组合配置前后一致。只使用 pnpm 离线模式、禁止安装脚本；不触碰用户原有 profile、原有运行进程或模型服务。结束恢复当前进程原环境变量，保留临时目录及每步日志，不自动删除。需要 Node 启动器时可指定 `-DshCommand` 与 `-DshPrefixArgs`。完整宿主安装不属于此脚本；配置成功也不是实际 Web 组件挂载的证明。该脚本已在开发环境通过 PowerShell 语法检查及程序化 CLI **测试替身**的正常安装/卸载、错误版本拒绝和环境恢复检查；Windows 上使用真实 DSH 0.2.2-rc.5 和 pnpm 10.33.0 已通过全部六步。脚本采用独立存储目录、复制模式和提升式布局。请确保插件能解析到宿主的 dsh-tools 和 schemastery 两个共享依赖。离线复现替身检查：`pwsh -NoProfile -File scripts/test-profile-fixture.ps1 -BundlePath $bundle`（不会运行真实 DSH）。

用户实际使用时，在目标 DSH profile 中确认已授权安装后，可通过 `dsh plugin --profile web add file:/<absolute-archive-path>` 安装本地压缩包，再通过 `dsh plugin --profile web remove dsh-multimodel-supervisor` 卸载。Windows `file:C:/...`，包含空格整个参数需加引号。离线及禁脚本参数优先参照上述脚本。首次安装的 profile 名必须与实际启动的 profile 一致。不要直接将演示替换真实项目的既有配置；桌面版的专用 profile 安装方式需按对应官方文档单独核实。不要把 `allow-version --accept-risk` 作为普通安装的一部分。

## 3. 无模型联网的宿主检查（人工）

1. 如真实 CLI 已可用，在新隔离 `DSH_HOME` 中执行第 2 节；新建一个独立测试 profile，仅在回环接口启动该 profile 的 Web 客户端，按 CLI `--help` 确认参数，禁止外部公开监听。
2. 通过宿主插件管理确认 `dsh-multimodel-supervisor` 被加载；如支持工具检视，确认 `multimodel_ping`、`multimodel_status`、`multimodel_plan` 已注册。`multimodel_execute`、`multimodel_usage`、`multimodel_dashboard` 只在原生委派等服务可用时出现。
3. 验证已加载的 Web 客户端模块，无缺失 `./client` 或 `tool.call.toolview` 错误。随后在不执行模型 API 的前提下验证原生记录回放（若宿主支持导入测试记录）。无可调用的原生记录则记为未验证，不能伪造已经加载的工具卡片。
4. 退出测试进程；卸载插件并重新启动该隔离 profile，核对工具和卡片不再注册。不要删除用户原有 profile 或会话。

## 4. 真实模型协作演示（需要已授权的模型与实际调用预算）

在新建的空演示工作区执行，勿在已有工程中直接运行。使用 DSH 已配置的实际模型路由，在 profile 的 `cordis.patch.yml` 合并 [角色配置示例](../examples/model-roles.patch.yml)。不要覆盖其他插件条目；用真实 provider/model ID 替换所有占位符。在原生 Subagent 的模型选择和权限中明确授权 Worker 和 Reviewer 的实际路由，然后在该 profile 新建 Lead 会话。用户确认模型请求、费用及工作目录权限后，再进行以下步骤。

| 步骤 | 会话中的要求 | 验收 |
| --- | --- | --- |
| 1 | 调用 `multimodel_ping`，再调用 `multimodel_status` | ping loaded；配置 ready；实际角色路由正确。不等同于 API 在线。 |
| 2 | 读取 `examples/demo-plan.json`，只调用 `multimodel_plan`，不要执行 | 两个自动路由任务；根据能力选 Worker，任务前后顺序不变；预览没有执行副作用。 |
| 3 | 用户确认预览后，用完全相同参数调用 `multimodel_execute` | 原生子会话实际执行；每个 Worker 交付真实产物及证据；不同能力 Worker 参与；独立 Reviewer 会话审核，通过后才交接。发现问题时在上限内返工，不能强迫模型给出通过结论。 |
| 4 | 调用 `multimodel_dashboard` / `multimodel_usage` | 卡片显示模型角色、两任务及实际轮次、最终审核、已报告 Token 和覆盖；未知成本为未知。查看原生记录，刷新历史，校验展示与 canonical 一致。 |
| 5 | 用户在另一次演示执行中原生取消 | 无新任务/审核；等待已启动 activation 释放；未审核状态不得标通过；不自动回滚文件。 |
| 6 | 退出并启动隔离 profile、移除插件 | 检查卸载后的工具状态；确保用户真实 profile 和工程没有被修改。 |

演示验收记录应包含日期、DSH/Node 版本、插件 Git SHA、非敏感角色 ID、工作区范围、实际工具返回状态、Reviewer 的证据与失败条件、实际测试命令及退出码、任务/模型用量覆盖状态、截图（不含凭据）。**不记录 API Key、完整会话内容、模型密钥或服务商鉴权头。** 真实账单、模型选择及权限由用户确认；用量统计不是硬预算，费用只是配置价格下的估算。不得凭合成数据宣称真实模型通过。

## 5. 交付边界及人工签收清单

- [x] 源码入口 / 路由 / 原生委派 / 独立审核 / 有限返工 / 受控并行 / 用量 / Web 管理卡片的自动化测试。
- [x] 实际包白名单检查、实际包 host/client 导出、SDK 加载/调用/卸载、React SSR 验证（`npm run verify:bundle`）。
- [x] 真实 DSH CLI 隔离 profile 安装、卸载与 Web 宿主页面及客户端资源检查。
- [ ] 实际会话中的卡片交互、历史回放和卸载后重启检查。
- [ ] 实际授权模型的多模型执行、人工确认独立审核与返工/取消、真实账单对照及 Web 记录回放。
- [ ] 人工代码审查与签收；由用户确认是否合并、发布，不在开发 PR 中自动完成。

2026-12-15 已在 Windows 上安装固定版本宿主。回环地址上的认证首页和包含监工插件的客户端脚本均返回 HTTP 200。未调用付费模型。验收细节见源码仓库中的 `docs/HANDOFF.md`。
