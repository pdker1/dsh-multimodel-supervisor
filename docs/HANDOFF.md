# 角色 F — 多模型监工插件

## 当前状态

- 成员：pdker1；角色：F；当前步骤：F02（模型角色配置与任务计划预览）。
- 目标仓库：`pdker1/dsh-multimodel-supervisor`，目标分支 `main`。成员已明确将项目由初始团队仓库改为个人新仓库；原仓库与 SVG 项目只读。
- 已完成：F01 已通过测试并创建 [PR #1](https://github.com/pdker1/dsh-multimodel-supervisor/pull/1)；F02 实现和回归已通过，[PR #2](https://github.com/pdker1/dsh-multimodel-supervisor/pull/2) 已创建并核实。
- 下一步：F03 原生子智能体执行与任务交接；按 F02 PR 真实时间计算下一次最早新 PR 时间。

## F01 — 原生插件入口与最小调用

### Git 与范围

- 分支：`p2/f/01-native-entry`；base：`main`；基线 SHA：`c5e7184d76f2db43872f9eb5264deb1a5a6f6344`。
- 实现 SHA（GitHub）：`43648cc8933a6e7d04f1be1150f6dc3567792b61`。
- 本地实现提交：`0b01459fc6892e55ed32a372e13e057b88fe6d91`。本地和实际 GitHub 实现树均为 `fdac703a2bd3d564261607e90b860999da5620de`，验证内容一致。因本地 Git Credential Manager 在当前沙箱无法运行，使用 GitHub 连接器从已知基线创建真实分支、树及提交，不向 main 推送。
- 依赖 PR：无。
- 文件：`package.json`、`package-lock.json`、`cordis.patch.yml`、`src/index.js`、`test/native-smoke.test.js`、`.gitignore`、`README.md`、`docs/HANDOFF.md`。

### 功能与验收

F01 的目标是锁定真实 SDK 版本并完成能被 DSH 注册、调用和卸载的最小工具；后续模型路由、执行、审核与界面未提前实现。

- 插件入口：`src/index.js` 的 `apply(ctx)`，声明 `inject = ['tools']`，通过官方 SDK `defineTool` 注册 `multimodel_ping`。
- 工具入参：空对象 `{}`。输出：

```json
{"status":"loaded","plugin":"multimodel-supervisor","targetHost":"0.2.2-rc.5"}
```

- `loaded` 仅表示入口工具可调用，不代表模型可用、审核完成或协作就绪。无模型调用、无文件或网络副作用。
- Bundle 入口：`package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`。

### 版本与参考实现

- 2026-12-08 已运行 `npm view @deepseek-ai/dsh version`，实际可获取版本为 `0.2.2-rc.5`；该版本 npm 元数据要求 Node.js >=24.9.0。已下载匹配版本的真实 `@deepseek-ai/dsh-tools`、`dsh-tool-executor-native` 和 `dsh-system-prompt` 包，检查其源码、类型和调用格式。
- [官方工具开发](https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/tool) 与 [官方打包说明](https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/publish)：提供 Cordis apply、工具注册和 bundle patch 格式。
- [dsh-find-plugin](https://github.com/awesome-dsh-plugin/dsh-find-plugin) 0.4.0：通过 npm pack 读取了真实发布包的 `src/index.ts`、package 和 patch，确认其使用 Cordis 插件入口与工具注册。该插件实现联网搜索；本项目 F01 仅采用入口形式，主动调用本地无副作用工具，不复用其网络、缓存或凭据处理。参考插件的旧版 peerDependency 范围不直接照搬，本项目锁定已验证的 0.2.2-rc.5 SDK。

### 测试与证据

环境：Windows，实际执行测试为 Node.js **v24.23.0**；npm 10.9.9。系统 Node.js 22 不满足宿主要求，因此使用隔离目录下的官方 npm 平台二进制执行测试。未修改系统 Node。

| 检查 | 真实命令 | 结果 |
| --- | --- | --- |
| 依赖安装 | `npm install --ignore-scripts --no-audit --no-fund --fetch-retries=0 --fetch-timeout=20000` | 通过，20 个包；系统 Node 22 安装时产生引擎告警，实际运行使用 Node 24 |
| 语法 | Node 24 `--check src/index.js` | 通过 |
| 原生 SDK 冒烟 | Node 24 `--test` | 1 项通过，0 失败；真实 Cordis Context、SystemPrompt、ToolsService 与 NativeToolExecutor 加载插件，调用工具得到 canonical value 和展示内容，卸载后工具消失 |
| 打包清单 | `npm pack --dry-run --ignore-scripts --json` | 通过，4 项文件（README、patch、package 与入口），无秘密或构建产物 |
| Git 暂存检查 | `git diff --cached --check` | 通过 |
| 完整 DSH GUI 安装与真实模型 API | 未执行 | 待后续真实宿主演示；本阶段使用真实 SDK 注册与执行器，不声称完整客户端已联调 |

初次使用 `node@24` 安装时，Windows 沙箱不允许 npm 创建硬链接；随后选择官方平台包 `node-win-x64@24` 并用实际二进制运行测试，成功。此前从网上直接取得未经验证的 SDK 接口的方案未采用。

### AI 建议与人工复核

- AI 建议：使用实际 DSH SDK 的工具注册，而非自己实现虚假的宿主；检查包源码与 API 类型，真实执行了 smoke 测试并复验。
- AI 建议：对版本采用精确约束，防止预览版 API 漂移；已采纳。
- 待本人确认：用户需亲自查看本 PR 改动，使用 Node 24 执行 `npm ci; npm test`，确认工具输出与测试结论。人工复核尚未执行，不代替本人声明通过。

### PR 时间与交接

- 先前 PR：创建前已再次查询原团队 dsh、SVG 仓库与本个人仓库的全状态 PR 列表，均为空。
- 本次 PR URL：[PR #1](https://github.com/pdker1/dsh-multimodel-supervisor/pull/1)，base `main`、head `p2/f/01-native-entry`；GitHub 回读确认 Files changed 含 `docs/HANDOFF.md`。
- 本次 GitHub createdAt：2026-12-08T11:40:20Z（北京时间 2026-12-08 19:40:20）。
- 下一次最早 PR 时间：2026-12-08T12:00:20Z（北京时间 2026-12-08 20:00:20）。

### 风险、集成与后续

- SDK 开发预览版，仅支持已验证的精确目标版本；完整宿主进程与模型调用未执行。
- 组长复核入口 `src/index.js` 的 `apply`、`test/native-smoke.test.js`；本阶段可独立验收、无外部接口。
- F02 起建立模型角色配置与任务输入校验，后续分开实现执行、审查、返工与取消、并行、智能路由、成本、UI、演示。前一步未合并时按依赖分支逐级衔接，最终目标仍为 main。

## F02 — 模型角色配置和预览

### Git 与范围

- 分支：`p2/f/02-model-plan`；暂定 base：`p2/f/01-native-entry`；最终目标：`main`。
- 基线 SHA：`7d2446b4100b7f31cce48fe2052baf93a4607c85`；基线是在 F01 PR 成功后回读的实际远端提交，已将真实远端 Git 对象导入本地。
- 实现 SHA（GitHub）：`a49114fb9dc38bf8d256d7702d1848747d4f1927`。
- 本地实现 SHA：`4dfc22abea2f3c7fa1e097ab7323ff138fc752b1`；实现树 `10626c93be776bc3f13eee4a3cc6a73b389c4a22` 与 GitHub 一致。
- 依赖：[F01 PR #1](https://github.com/pdker1/dsh-multimodel-supervisor/pull/1)，当前仍 open。若父 PR 已合并，创建 F02 PR 前核实 base 是否可改回 main，并确认差异仅含 F02。
- 改动文件：`src/plan.js`、`src/index.js`、`examples/model-roles.patch.yml`、`test/plan.test.js`、`package.json`、`package-lock.json`、`README.md`、`docs/HANDOFF.md`。

### 功能与验收

- 通过实际 Schemastery 配置验证设定 Lead、多个 Worker 与可选 Reviewer；缺省 Reviewer 使用 Lead 路由。每个 Worker 具有唯一别名、完整 provider/model 且不能与 Lead/Reviewer 使用相同路由。
- `multimodel_status` 输出已配置角色与任务上限，`ready` 仅表示配置完整；未检查 API 可用性或模型强度。
- `multimodel_plan` 接收 goal、acceptance、tasks（title/instruction/scope/criteria/worker），根据用户配置解析 Worker 别名，生成顺序任务预览（`status: "preview"`）。
- 配置及计划校验拒绝空字段、不完整路由、重复别名、不在配置内的 Worker、超限任务和单字段长度超限；中文换行、代码块及重复预览结果保持一致。
- 预览无模型调用、文件写入、上传或执行。真实子智能体运行、审核门禁、返工、并行、智能路由、成本与 UI 均留待对应步骤。

示例：合并 `examples/model-roles.patch.yml` 到 profile 的 patch，替换示例中的真实模型 ID。调用 `multimodel_status`，再按 README JSON 示例调用 `multimodel_plan`。F01 的 ping 工具仍可使用。

### 测试

环境沿用 F01（Node.js v24.23.0、DSH SDK 0.2.2-rc.5）；新增直接依赖 `@deepseek-ai/schemastery ~3.19.0`，锁文件同步。

| 检查 | 真实命令 | 结果 |
| --- | --- | --- |
| 锁文件更新 | `npm install --package-lock-only --ignore-scripts --no-audit --no-fund --offline` | 通过 |
| 语法 | Node 24 `--check src/index.js`、`--check src/plan.js` | 通过 |
| 单测与实际 SDK 回归 | Node 24 `--test` | **6 项通过、0 失败**：F01 回归 1 项 + F02 5 项，含真实原生执行器的未配置/已配置状态、预览以及无效输入 |
| 打包清单 | `npm pack --dry-run --ignore-scripts --json` | 通过，6 项文件，含角色配置示例与 plan.js |
| Git 暂存检查 | `git diff --cached --check` | 通过 |
| 完整 DSH GUI / 模型 API | 未执行 | 本步不触发模型，待 F03 与最终演示 |

AI 建议：采用纯计划验证与实际 SDK 工具封装分离，避免先做后续执行；使用明确占位模型 ID 避免猜测。实际检查 SDK 参数/输出 schema 并验证成功，涵盖非法输入。待本人确认：阅读文件差异，在 Node 24 下运行 `npm ci; npm test`，确认预览不执行工作。

### PR 时间与续接

- 上一 PR：[PR #1](https://github.com/pdker1/dsh-multimodel-supervisor/pull/1)，真实创建时间 2026-12-08T11:40:20Z（北京时间 19:40:20）。
- F02 最早新 PR 时间：2026-12-08T12:00:20Z（北京时间 20:00:20）；创建前再次核实本人在相关仓库的全部状态 PR，发现更新记录则重新计时。
- 本次 PR URL：[PR #2](https://github.com/pdker1/dsh-multimodel-supervisor/pull/2)，base `p2/f/01-native-entry`，head `p2/f/02-model-plan`；回读证实 Files changed 包含 `docs/HANDOFF.md`。
- 本次 GitHub createdAt：2026-12-08T12:03:46Z（北京时间 20:03:46）。
- 下一次最早新 PR 时间：2026-12-08T12:23:46Z（北京时间 20:23:46）。
- 下一步：F03 仅实现原生子智能体执行与交接。若前置 PR 已合并，按顺序调整 base。
- 风险：模型可用性、强弱与权限尚未验证；实际工作调度必须在 F03 通过真实 SDK 接线后实现。组长复核 `src/plan.js` 中 `normalizeConfig`、`preparePlan` 与 `src/index.js` 工具配置。
