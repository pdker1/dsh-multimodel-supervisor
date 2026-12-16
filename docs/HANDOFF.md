# 角色 F — 多模型监工插件

## 当前状态

- pdker1 担任角色 F。F05e [PR #10](https://github.com/pdker1/dsh-multimodel-supervisor/pull/10) 已创建并核实。真实 CLI 安装、卸载和 Web 资源检查通过，真实模型验收待完成。
- 目标仓库：`pdker1/dsh-multimodel-supervisor`，目标分支 `main`。成员已明确将项目由初始团队仓库改为个人新仓库；原仓库与 SVG 项目只读。
- 已完成：F01 [PR #1](https://github.com/pdker1/dsh-multimodel-supervisor/pull/1)、F02 [PR #2](https://github.com/pdker1/dsh-multimodel-supervisor/pull/2)、F03 [PR #3](https://github.com/pdker1/dsh-multimodel-supervisor/pull/3)、F04a [PR #4](https://github.com/pdker1/dsh-multimodel-supervisor/pull/4)、F04b [PR #5](https://github.com/pdker1/dsh-multimodel-supervisor/pull/5)、F05a [PR #6](https://github.com/pdker1/dsh-multimodel-supervisor/pull/6)、F05b [PR #7](https://github.com/pdker1/dsh-multimodel-supervisor/pull/7) 已创建并核实；F05c 通过 46 项测试。
- F05c [PR #8](https://github.com/pdker1/dsh-multimodel-supervisor/pull/8) 已创建并核实；F05d 通过 52 项测试。
- F05d [PR #9](https://github.com/pdker1/dsh-multimodel-supervisor/pull/9) 已创建并核实。
- F05e 已通过 53 项源码与 SDK 自动测试、实际压缩包加载调用卸载和客户端 SSR、隔离 profile 安装/卸载脚本的测试替身检查；已在 DSH 0.2.2-rc.5 上复验，真实模型端到端联调未执行。
- 下一步是在已安装的 DSH 环境中验证会话卡片交互和真实模型协作，之后由人工审查签收。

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

## F03 — 原生子智能体执行与交接

### Git 与范围

- 分支：`p2/f/03-native-execution`，暂定 base：`p2/f/02-model-plan`，最终目标：`main`。
- 基线 SHA：`eeb8bacde7b89073c4124b533eaf46d1121cffd3`；F02 PR 成功后回读并导入真实远端 Git 对象。
- 实现 SHA（GitHub）：`00a4b5a9ab488dcf3f8df53da3a4040571aef8a7`。
- 本地实现 SHA：`0c7c86195733fee19b766a6fe81603e7095f78b5`；实现树 `08fb3709690649a3fa4b1889c411ebb9b9571836` 与实际 GitHub 树完全一致。
- 依赖：[F02 PR #2](https://github.com/pdker1/dsh-multimodel-supervisor/pull/2)，当前 open；待父 PR 按顺序合并后调整目标及核对差异。
- 文件：`src/execution.js`、`src/index.js`、`test/execution.test.js`、`package.json`、`README.md`、`docs/HANDOFF.md`。

### 功能与接口

- `multimodel_execute` 新增原生执行入口，输入与 `multimodel_plan` 相同。仅在 `subagents`、`sessionProjections`、`llm` 服务齐备时注册。F01/F02 的无副作用工具仍可独立使用。
- 所有任务启动前校验实际根 Agent、当前 Lead provider/model、DSH 会话授权名单、委派深度、原生 spawn 能力、所有不同 Worker 的模型路由可用性；未通过则拒绝，不发起子任务。
- 通过实际版本支持的 `ctx.subagents.startActivation` 调用 native spawn，`delivery: "caller"`，传入父 Agent、`agentOptions`、`outputSchema`、同一取消信号、深度上限 1。等待 `activation.result` 后释放该 activation 的句柄，而非等待任意会话。
- 按计划顺序调用不同模型；每个 Worker 的结构化报告含 summary、deliverables、verification、blockers，后续任务获得前序报告（数据，不是指令）。保留 child Session ID。任何阻塞、无效报告、模型失败或上下文超限均暂停后续任务并交回主模型。
- 输出 `executed` / `needs_lead` 及 `reviewRequired: true`；不能当作最终验收通过。F04a 才接入独立强模型审核门禁，F04b 才完善返工与异常/隐私策略。本步不提前实现并行、成本或 UI。

调用示例：在 DSH 中设置 Lead、Worker 路由，启用原生子模型选择并将实际 Worker 加入授权名单，重新开启使用 Lead 的会话。先用 F02 的 JSON 示例调用 `multimodel_plan`，确认范围后以同输入调用 `multimodel_execute`。完成后将结构化报告交回 Lead。

### 版本依据、真实测试和复现

已取得实际发布的 `@deepseek-ai/dsh-subagent@0.2.2-rc.5`、`@deepseek-ai/dsh-subagent-spawn-in-process@0.2.2-rc.5`、`@deepseek-ai/dsh-tool-subagent@0.2.2-rc.5` npm 包，检查 `types.d.ts`、`src/index.ts`、`src/child-agent.ts` 与原生工具的 `model-selection-state.ts`、`model-selection.ts`；不是根据开发主干猜测接口。

关键版本差异：0.2.2-rc.5 的用户授权是持久的每会话 projection `subagentModelSelectionPolicy`，而不是后期版本的实时设置读取。采用该精确版本仍公开但已标记 deprecated 的 `ctx.sessionProjections.stateOf(session, key)` 读取已存在的原生 projection；缺失时 fail closed，要求开启新的授权会话。不注册重复 projection 或自行扩大授权。对模型调用配置使用同版本原生工具所用的 `ctx.llm.resolveCallConfig`。

| 检查 | 真实命令 | 结果 |
| --- | --- | --- |
| 语法 | Node v24.23.0 `--check src/index.js`、`--check src/plan.js`、`--check src/execution.js` | 通过 |
| 真实 SDK 注册/执行封装与替身 | Node v24.23.0 `--test` | **11 项通过、0 失败**（F01/F02 6 项回归 + F03 5 项），含多模型顺序、报告传递、根 Agent/会话授权/预检拒绝、阻塞、取消释放及真实工具 schema 验证 |
| 包检查 | `npm pack --dry-run --ignore-scripts --json` | 通过，7 项文件，含 execution.js、plan.js、角色配置示例 |
| Git 暂存检查 | `git diff --cached --check` | 通过 |
| 完整 DSH 客户端/真实 LLM | 未执行 | 测试使用实际 DSH 工具注册器、原生工具执行器及 SDK 输出 schema；子智能体/LLM 阶段使用严格匹配已查阅接口的测试替身，并未产生实际模型调用或真实文件改动。最终演示仍需在配置好模型的宿主执行。 |

AI 建议：通过原生模型选择 policy 门禁而非自行开放模型路由；对照 0.2.2-rc.5 包源码修正主干版本假设后采纳。所有任务预检在启动之前，避免后项缺权限时已经执行前项。测试实际在 Node 24 运行。待本人确认：阅读 `src/execution.js`，运行 `npm ci; npm test`；最终在已配置的真实 DSH 环境用两个不同模型实际调用并核实 Session 记录。

### PR 时间与续接

- 上一 PR：[PR #2](https://github.com/pdker1/dsh-multimodel-supervisor/pull/2) 的真实创建时间为 2026-12-08T12:03:46Z（北京时间 20:03:46）。
- F03 最早新 PR：2026-12-08T12:23:46Z（北京时间 20:23:46）；创建前重新查询相关三个仓库的全状态 PR、核实本人账号与时间、避免重复。
- 本次 PR URL：[PR #3](https://github.com/pdker1/dsh-multimodel-supervisor/pull/3)，base `p2/f/02-model-plan`，head `p2/f/03-native-execution`；回读确认 Files changed 包含 `docs/HANDOFF.md`。
- 本次 GitHub createdAt：2026-12-08T12:26:55Z（北京时间 20:26:55）。
- 下一次最早新 PR 时间：2026-12-08T12:46:55Z（北京时间 20:46:55）。
- 风险：任务范围及不再委派是提示要求，非新权限边界；原生 DSH 继承权限和审批规则。本步失败可能保留部分文件修改，Lead 需检查。报告可能含用户任务内容，必须使用用户授权的模型配置。
- 后续：F03 PR 核实成功后，F04a 以独立强模型审查本步产物并实现证据门禁。复核 `src/execution.js` 的 `preflightExecution`、`executePlan` 与新工具注册，保持 F01/F02 回归、真实宿主未验证项不得虚报。

## F04a — 独立强模型审核门禁

### Git 与范围

- 分支：`p2/f/04a-independent-review`；暂定 base：`p2/f/03-native-execution`；最终目标：`main`。
- 基线 SHA：`3adb4247f09f3ad6fe8bd19a75e14a603e105331`，F03 PR 成功并回填后回读并导入真实远端 Git 对象。
- 实现 SHA（GitHub）：`d016f229743505057753a6689ab934bbd86eb769`。
- 本地实现 SHA：`ec5e3d87a74aaa6bf8c17c5e76971bfaf7436315`，实现树 `44701990e8a70608e8bfc912828cac904001d797` 与 GitHub 一致。
- 依赖：[F03 PR #3](https://github.com/pdker1/dsh-multimodel-supervisor/pull/3)，仍 open；父 PR 合并后核对差异及目标。
- 文件：`src/review.js`、`src/execution.js`、`src/index.js`、`test/execution.test.js`、`examples/model-roles.patch.yml`、`package.json`、`README.md`、`docs/HANDOFF.md`。

### 功能与验收门禁

- 在原生执行基础上强制每任务启用独立 Reviewer：缺省使用主模型路由，也可配置第三种强模型。启动任何 Worker 前预检所有 Worker 和 Reviewer 的会话授权与模型可用性，且 spawn 必须支持新鲜上下文（`inheritsParentContext: false`）。
- Worker 提交候选报告后，Reviewer 在独立子会话阅读真实产物、检查验收条件和测试证据；使用 `REVIEW_REPORT_SCHEMA` 返回 `decision`、summary、issues、evidence。
- 只有明确 approved、无未解决 issues、evidence 非空且 Worker 自报 blockers 为空，任务才通过并交接给后项。缺失/非法/矛盾结论、拒绝、无法审核、模型失败、超限或取消都不能通过。
- 所有单项通过后，强制执行另一个独立整体验收，对比完整目标、前后任务及可能的回归；即使只有一个任务也要整体审核。
- `multimodel_execute` 最终只在全部门禁通过时返回 `status: "approved", reviewRequired: false`；否则 `needs_lead`，停止剩余任务。每项输出保留 worker Session ID、reviewSessionId、具体报告与审核证据，最终审查记录在 integration。
- F04a 不自动返工：revise 反馈给 Lead，F04b 才加入有上限的自动修正。未提前实现并行、自动路由、成本、UI。

调用示例：按 README 配置 Worker 与 Reviewer，原生 DSH Subagent 允许名单必须同时包含所有使用的 Worker 和 Reviewer（Reviewer 使用 Lead 时也授权 Lead 路由），重新创建主会话。先预览，再调用 `multimodel_execute`。只有 approved 表示插件模型审核门禁通过，仍须根据证据如实向用户汇报。

### 测试与证据

沿用 Node.js v24.23.0、真实 DSH SDK 0.2.2-rc.5。未添加外部模型依赖或运行真实 LLM。

| 检查 | 真实命令 | 结果 |
| --- | --- | --- |
| 语法 | Node 24 分别 `--check src/index.js`、`src/plan.js`、`src/execution.js`、`src/review.js` | 通过 |
| 回归及审核 | Node 24 `--test` | **15 项通过，0 失败**。保留 F01–F03 关键断言并调整预期为强制审核；新增无证据/矛盾/拒绝/异常、整体失败、独立第三模型路线、最终审核释放阶段取消等用例 |
| 原生结构化 schema | 同一 SDK 测试调用 `assertObjectJsonSchema`、`validateJsonSchemaValue` | Worker 与 Reviewer schema 和 canonical result 均验证成功 |
| 打包 | `npm pack --dry-run --ignore-scripts --json` | 通过，8 项文件，含 review.js |
| Git 暂存检查 | `git diff --cached --check` | 通过 |
| 真实客户端、模型与文件审查 | 未执行 | 使用真实 DSH 工具 SDK 和可控子智能体/模型测试替身，不声称实际模型验证了真实项目 |

AI 检查与修正：选择独立原生 spawn 审核而非让 Worker 自评，核对精确版本 spawn 的独立上下文能力，全部角色在工作开始前预检。测试发现取消与 final approval 必须有明确边界，增加审核句柄释放后取消检查与对应复验。待本人确认：阅读变更、在 Node 24 运行 `npm ci; npm test`，最终实机运行并亲自核查 Reviewer 证据。

### PR 时间与后续

- 上一 PR [#3](https://github.com/pdker1/dsh-multimodel-supervisor/pull/3) 真实创建时间 2026-12-08T12:26:55Z（北京时间 20:26:55）。
- 下一条 F04a PR 最早时间 2026-12-08T12:46:55Z（北京时间 20:46:55）；创建前检查本人相关仓库最新所有状态 PR、账号与时间，防止重复或提前创建。
- 本次 PR URL：[PR #4](https://github.com/pdker1/dsh-multimodel-supervisor/pull/4)，base `p2/f/03-native-execution`，head `p2/f/04a-independent-review`；回读确认 Files changed 包含 `docs/HANDOFF.md`。
- 本次 GitHub createdAt：2026-12-08T12:48:56Z（北京时间 20:48:56）。
- 下一次最早新 PR 时间：2026-12-08T13:08:56Z（北京时间 21:08:56）。
- 待复核：`src/review.js` 的 `normalizeReview` / 审核提示，`src/execution.js` 的 `reviewCandidate` / `executePlan` / 预检。Reviewer 的只审查不修改要求属于提示，不是新的硬性只读沙箱；原生 DSH 权限仍生效。审核证据属于模型提交的判断，不能保证绝对正确。保留未通过的工作区状态供 Lead 检查。
- F04a PR 核实成功后继续 F04b 自动返工、完整取消异常策略和隐私边界。

## F04b — 有限返工与失败边界

### Git 与范围

- 分支：`p2/f/04b-bounded-revision`；暂定 base：`p2/f/04a-independent-review`；最终目标：`main`。
- 基线 SHA：`d126995e3e73f5b0ae6b3cd8c0f9d2adcdfd8378`；F04a PR #4 核实 open，以上为真实远端头提交。
- 实现 SHA（GitHub）：`f869f4bfa1bdb8e6908dc2ccb19358684291f620`。
- 本地实现 SHA：`21d8ad22628a5d8e5f7f9f279b529b0b1c282d50`；实现树 `a8f6da5d346fdca71d816b32f87540b56eba66e4` 与 GitHub 完全一致。
- 依赖：[F04a PR #4](https://github.com/pdker1/dsh-multimodel-supervisor/pull/4)，父 PR 合并后核对差异及目标。
- 文件：`src/execution.js`、`src/review.js`、`src/index.js`、`src/plan.js`、`src/privacy.js`、`test/execution.test.js`、`test/plan.test.js`、`examples/model-roles.patch.yml`、`package.json`、`README.md`、`docs/HANDOFF.md`。

### 功能与失败边界

- 配置 `maxRevisions` 为每项任务的额外返工次数，缺省 2、有效范围 0–5。首次执行不计入返工次数；0 禁用返工，Lead 不能通过工具入参修改配置额度。
- 仅结构合法且含待修复问题的 revise 结论触发新的同路由 Worker；传递原始任务范围、前一轮候选报告、独立审查意见，并要求只修复原范围内的问题。新的 Reviewer 复核候选产物以及上一轮缺陷，不采用 Worker 自审。
- 每项 `attempts` 保留各轮会话、报告、审核意见、状态与失败原因；任务顶层保留末轮结果。有效通过的任务才允许交接后续任务，最终整体验收仍必须通过。整体验收失败由 Lead 处理，不自动扩大返工范围。
- 任何 blocked、无效或缺失报告、权限/路由异常、超限、清理失败及疑似凭据数据都不能继续自动执行。额度耗尽返回 `needs_lead`，不安排后续任务。
- 取消通过 AbortSignal 传递到原生 spawn；对已取得 activation 的等待使用取消竞争，并保证移除监听、释放句柄及释放完毕后再次检查取消。若原生创建或释放阻塞，无法由插件保证即时强制停止；对已有文件更改不自动回滚。
- 校验插件管理的任务、配置、结构化审核和执行报告，拦截常见凭据格式并禁止进一步转发/回显，模型异常使用通用原因。无独立网络接口，沿用用户授权的原生 DSH 路由。此检测非完备 DLP，不能扫描文件、原始 DSH 会话或清除已经发送给模型的数据。返工范围及 reviewer 只读要求是提示约束，非新的硬权限边界。

### 测试与证据

| 检查 | 真实命令 | 结果 |
| --- | --- | --- |
| 语法 | Node v24.23.0 对 src 下 5 个 JS 文件执行 `--check` | 通过 |
| 全量回归及返工边界 | Node 24 `--test` | **23 项通过、0 失败**。覆盖同 Worker 重新执行、新 Reviewer、次数上限 0/1/2/5、blocked/非法审核不重试、凭据拦截、取消未完成模型结果、清理失败、授权撤销、预检异常脱敏 |
| 实际 SDK canonical schema | 原生 SDK 测试 `validateJsonSchemaValue` | 包含返工与独立复审记录的结果通过 |
| 打包 | `npm pack --dry-run --ignore-scripts --json` | 通过，9 项文件，含 privacy.js；未实际发布 |
| Git 暂存检查 | `git diff --cached --check` | 通过 |
| 实际 DSH 客户端与模型 API | 未执行 | 真实 SDK 结合可控原生子智能体/模型测试替身；未进行真实 LLM 调用或实际文件维修演示 |

AI 检查：采用明确的有限状态转换，避免把任何模型错误都解释成可重试；增加取消竞争、清理边界及原生授权再检查测试。待本人确认：核对 `src/execution.js` 与 `src/privacy.js` 实现、以 Node 24 运行全部测试、最终使用授权真实小模型和大模型演示至少一轮实际返工并亲自核查证据。

### PR 时间与续接

- 上一 PR [#4](https://github.com/pdker1/dsh-multimodel-supervisor/pull/4) 的真实创建时间为 2026-12-08T12:48:56Z（北京时间 20:48:56）。
- F04b PR 最早时间为 2026-12-08T13:08:56Z（北京时间 21:08:56）；创建前重新读取相关仓库全状态 PR 并验证最新时间、账号、base/head，避免重复或提前创建。
- 本次 PR：[PR #5](https://github.com/pdker1/dsh-multimodel-supervisor/pull/5)，base `p2/f/04a-independent-review`，head `p2/f/04b-bounded-revision`；回读确认 11 项变更文件含 `docs/HANDOFF.md`。
- 本次 GitHub createdAt：2026-12-09T02:53:57Z（北京时间 10:53:57）。
- 下一次最早新 PR 时间：2026-12-09T03:13:57Z（北京时间 11:13:57）。F04b PR 核实成功后开始 F05a。

## F05a — 显式独立任务受控并行

### Git 与范围

- 分支：`p2/f/05a-controlled-parallel`；暂定 base：`p2/f/04b-bounded-revision`；最终目标：`main`。
- 基线 SHA：`89c1f661c1ac6e5705abc34898c6c13fe4e217ca`，F04b PR #5 已核实并回填，导入真实远端 Git 对象。
- 实现 SHA（GitHub）：`07bbac1f459d32ee96ae2eb950e36e15e79183e5`。
- 本地实现 SHA：`f12b1fd1dd5f665d42585e0d69036e6b5e171604`；实现树 `2bae237975d755f3c59fd20f8cfee61e5a351f9d` 与 GitHub 完全一致。
- 依赖：[F04b PR #5](https://github.com/pdker1/dsh-multimodel-supervisor/pull/5)，父 PR 合并后核对差异和目标。未向 main 直接推送或合并。
- 文件：`src/schedule.js`、`src/plan.js`、`src/execution.js`、`src/index.js`、`src/review.js`、`test/execution.test.js`、`test/plan.test.js`、`README.md`、`package.json`、`examples/model-roles.patch.yml`、`docs/HANDOFF.md`。

### 功能与执行屏障

- 管理员配置 `maxParallel` 1–4，缺省 2；无分组任务仍逐项串行。Lead 明确声明相邻独立 `parallelGroup`，同时给出完整 `readPaths`、`writePaths`。若不确定依赖或共享资源，不分组。超出并发阈值的组顺序拆批，预览返回 `batches`；执行时重建调度，不信任外部生成的批次。
- 保守规范化工作区相对路径，拒绝通配符、歧义路径、设备名、根/绝对路径、目录穿越、重复声明；大小写无关，祖先/子路径视为重叠。只读/只读共享允许，写/读与写/写冲突拒绝整个计划，确保任何任务启动前校验，即使冲突在靠后的组中。
- 同批 Worker 原生 spawn 激活并发启动，接收相同的前批已批准交接数据；`Promise.allSettled` 等到全批结果和释放完成，再按计划顺序单项独立审核和有限返工。只有整批批准后按计划顺序交接进入后批；最终整体验收仍强制。
- 已启动 Worker 失败：等其它已启动 Worker 清理后标记未审核候选，停止后续批次；审核失败则不再审剩余候选、不进入后批。用户取消或任一 native AbortError 时向同批传播取消，等全部已得到句柄的释放；原生创建/释放阻塞仍无法保证即时停止。
- 插件实例执行锁覆盖各根会话，避免同一实例多个计划互相写。但不能阻止宿主其它工具或外部进程。已核对固定版本 `@deepseek-ai/dsh-subagent` manager 的 root capacity pool 与 `maxActiveSubagents` 限制；不绕过原生容量，容量不足导致当前批次失败。
- 路径冲突为词法声明级检查，不是硬性文件沙箱，无法识别软/硬链接、未知共享资源和模型越界；仅对明确独立且声明完整任务启用。原生权限仍生效。失败取消不自动回滚，应检查工作区。README 提供配置、两任务示例、返回语义和这些限制。

### 测试与证据

| 检查 | 真实命令 | 结果 |
| --- | --- | --- |
| 语法 | Node v24.23.0 分别 `--check src/*.js` 的 6 个 JS 文件 | 通过 |
| 全量回归及调度边界 | Node 24 `--test` | **33 项通过、0 失败**；新增 10 项测试：延迟响应真实交错、乱序完成和延迟释放屏障、上限 1/2/4、分组拆批、前后交接顺序、冲突和路由预检、失败清理、审核失败停止、取消传播、路径歧义和共享只读 |
| 真实 SDK 注册和 canonical schema | 同一 SDK 的 `tools.execute` 预览及 `validateJsonSchemaValue` | 并行计划/执行返回结构校验成功，另一个根会话执行被活动计划锁拒绝 |
| 打包 | `npm pack --dry-run --ignore-scripts --json` | 通过，10 项文件含 schedule.js；未发布 |
| Git 暂存检查 | `git diff --cached --check` | 通过 |
| 实际 DSH 客户端与模型 API | 未执行 | 真实 SDK 和与具体接口匹配的可控模型执行替身；没有声称测得真实 API 加速、实际文件隔离或真实 LLM 工作效果 |

AI 检查：选择显式分组和声明路径冲突否决，而非推测自然语言 scope 即独立；原生 SDK 支持每根共享容量池，保留宿主限制。验证所有在途 Worker 清理完才允许审核和解锁，修正了单任务批次继续透传原始取消 signal 的回归。待本人确认：阅读 `src/schedule.js`、`src/execution.js` 的批次与清理边界，Node 24 执行回归，最终真实 DSH 运行两个不冲突模型任务、观察独立会话与审核时序并复查实际文件。

### PR 时间与续接

- 上一 PR [#5](https://github.com/pdker1/dsh-multimodel-supervisor/pull/5) 真实创建时间 2026-12-09T02:53:57Z（北京时间 10:53:57）。
- F05a 最早新 PR 时间为 2026-12-09T03:13:57Z（北京时间 11:13:57）；创建前重新查询三个相关仓库的本人全状态 PR、账号、时间、base/head，防止重复或提前创建。
- 本次 PR：[PR #6](https://github.com/pdker1/dsh-multimodel-supervisor/pull/6)，base `p2/f/04b-bounded-revision`，head `p2/f/05a-controlled-parallel`；回读确认 11 项变更文件含 `docs/HANDOFF.md`。
- 本次 GitHub createdAt：2026-12-09T04:03:46Z（北京时间 12:03:46）。
- 下一次最早新 PR 时间：2026-12-09T04:23:46Z（北京时间 12:23:46）。F05a PR 核实成功后开始 F05b。

## F05b — 按声明能力与任务难度路由

### Git 与范围

- 分支：`p2/f/05b-capability-routing`；暂定 base：`p2/f/05a-controlled-parallel`；最终目标：`main`。
- 基线 SHA：`e958639b1ce3b56aae31c969373f13ab1a5fdd3a`，F05a PR #6 已核实并回填，导入真实远端 Git 对象。
- 实现 SHA（GitHub）：`acf78c552a9a19abc072df8ac8bf98e6b8ddd61b`。
- 本地实现 SHA：`f92d8274a1930a201433d7e517bf9b62807b0115`；实现树 `379d56f32fa16811d522ccf9c762741dc5e99af0` 与 GitHub 一致。
- 依赖：[F05a PR #6](https://github.com/pdker1/dsh-multimodel-supervisor/pull/6)，父 PR 合并后核对差异和目标，未向 main 推送或合并。
- 文件：`src/routing.js`、`src/plan.js`、`src/index.js`、`src/execution.js`、`src/review.js`、`test/plan.test.js`、`test/execution.test.js`、`examples/model-roles.patch.yml`、`README.md`、`package.json`、`docs/HANDOFF.md`。

### 功能与路由约束

- 管理员在 Worker 配置中声明 capabilities（coding/testing/research/documentation/analysis/general）、maxDifficulty（simple/standard/complex，默认 standard）及 priority（整数 0–100，默认 50，越小越优先）。旧 Worker 缺省能力为空，仍可手动选择；新增保留别名 auto。能力均为用户配置，general 非通配符，不依据模型名猜测能力。
- Lead 按任务风险和复杂程度确定 taskType 与 difficulty，`worker: "auto"` 启用自动路由。先筛选支持类型且最高难度不低于任务难度的 Worker，再按最小足够难度、较低 priority、配置顺序稳定排序，选择第一项。无匹配则拒绝计划（零模型调用），交回 Lead 拆解或调整配置，绝不自动使用 Lead/Reviewer。
- 手动显式别名继续兼容，不分类时不强制能力标签；显式任务分类时，手动模型同样必须符合能力与难度。错误或缺失分类拒绝，不回显未知原值。
- `multimodel_status` 显示声明能力；`multimodel_plan` 与 `multimodel_execute` 任务结果暴露实际 worker 路由及 routing（manual/auto、分类、排序候选别名、理由）。同一配置和参数确定性选同一路由；配置改变需重新预览。候选只是配置匹配，不表示授权或在线。
- 仍在任意执行之前预检所有已选角色和 Reviewer 的原生会话授权/模型路由。自动选择的 Worker 无权限或者不可用时直接失败，不静默换成另一候选。独立 Reviewer 不受路由影响，返工保持同一已选 Worker；受控并行、权限、取消、异常、隐私及最终审核门禁保留。
- 这一步不是模型质量、延迟或价格评估；未新增外部网络调用、真实模型知识库或 Token/成本统计。真实模型能力需要本人配置并验证，未以自动化测试声称实际能力匹配。

### 测试与证据

| 检查 | 真实命令 | 结果 |
| --- | --- | --- |
| 语法 | Node v24.23.0 分别 `--check src/*.js` 的 7 个 JS 文件 | 通过 |
| 全量回归与路由 | Node 24 `--test` | **39 项通过、0 失败**（较 F05a 新增 6 项）；声明配置校验、难度/优先级/稳定顺序、手动兼容、无匹配及错误分类、安全预检、并行与返工结果 |
| 实际 SDK schema | `tools.execute` 真实 status/plan，`validateJsonSchemaValue` 执行结果 | 自动路由预览、执行返回结构均通过；保留并行与执行锁测试 |
| 打包 | `npm pack --dry-run --ignore-scripts --json` | 通过，11 项文件含 routing.js；未发布 |
| Git 暂存检查 | `git diff --cached --check` | 通过 |
| 真实 DSH 客户端与模型 API | 未执行 | SDK 固定版本 0.2.2-rc.5，模型执行边界使用可控测试替身，无真实质量或价格评测 |

AI 检查：能力声明缺省为空防止未知模型被自动选中；明确同难度偏好并稳定决胜，禁止静默 fallback 避免模型发送范围改变；用同一 Worker 返工回归验证审核职责不变。待本人确认：阅读 `src/routing.js` 和 README 配置，Node 24 回归运行，最终真实宿主配置两种以上模型并核查不同类型任务实际使用的路由与审核会话。

### PR 时间与续接

- 上一 PR [#6](https://github.com/pdker1/dsh-multimodel-supervisor/pull/6) 真实创建时间 2026-12-09T04:03:46Z（北京时间 12:03:46）。
- F05b 最早新 PR 时间：2026-12-09T04:23:46Z（北京时间 12:23:46）；创建前重查三个相关仓库本人全状态 PR、作者、真实时间和 base/head，防止重复或提前创建。
- 本次 PR：[PR #7](https://github.com/pdker1/dsh-multimodel-supervisor/pull/7)，base `p2/f/05a-controlled-parallel`，head `p2/f/05b-capability-routing`；回读确认 11 项变更文件含 `docs/HANDOFF.md`。
- 本次 GitHub createdAt：2026-12-10T07:59:09Z（北京时间 15:59:09）。
- 下一次最早新 PR 时间：2026-12-10T08:19:09Z（北京时间 16:19:09）。F05b PR 核实成功后开始 F05c。

## F05c — Token 计量与成本估算

### Git 与范围

- 分支：`p2/f/05c-usage-cost`；暂定 base：`p2/f/05b-capability-routing`；最终目标：`main`。
- 基线 SHA：`b1047874e15f21a17a3cf2903b2a461708ae638b`，F05b PR #7 已核实并回填，导入真实远端 Git 对象。
- 实现 SHA（GitHub）：`983b6f0799ce00fff9b38876f7422da97e5b37c1`。
- 本地实现 SHA：`a659a6b097a5b6f5e1e53fb8d027c46f0f80892a`；实现树 `68c7cd2f9b6afd3b173cc68967970c1a13a5309b` 与 GitHub 一致。
- 依赖：[F05b PR #7](https://github.com/pdker1/dsh-multimodel-supervisor/pull/7)，父 PR 合并后核对差异及目标，不向 main 直接推送或合并。
- 文件：`src/usage.js`、`src/execution.js`、`src/plan.js`、`src/index.js`、`test/usage.test.js`、`README.md`、`examples/model-roles.patch.yml`、`package.json`、`package-lock.json`、`docs/HANDOFF.md`。

### 实现及计量边界

- 核实实际 SDK 0.2.2-rc.5 的 SubagentActivation/Result 不直接提供 Token。原生 SessionStore 有 `session/created`、`session/event`、`session/disposed`，公开 SessionEventMap 规定 assistant/message.data.usage 是适配器报告计量、assistant/attempt 保存未提交消息的模型尝试流；BlockAssembler 确认同尝试最后一帧 usage 为最终快照。未读取模型结构化报告中的自报计量，未读历史会话文件。
- 每次 Worker/返工/Reviewer/最终审核创建前以 randomUUID 预留原生 childId（核实原生 spawn manager 支持此字段）。只观察该份计划的匹配子 Session ID、准确父 ID、origin=subagent、非继承会话及对象身份；按事件 seq 去重，assistant/message 只取原生 usage 一次，assistant/attempt 只取最后 usage 帧。核对消息实际 model source 或尝试前 request/header 的真实路由；路由不明或不匹配不估价。
- `usage` 返回 totals、byRole、byModel（请求路由）、byTask 与 activations，记录角色、任务 ID/尝试号、子会话 ID、状态和计数覆盖。未获有效数据时省略 Token 和费用字段；已报告的 0 与缺失区分。缓存读写和未缓存输入在 SDK 中互斥，reasoning 是另列详情不再次累计计价；accountedTokens 是已报告各计量分量之和，totalTokens 仅在全部有效记录有 SDK 精确总计时显示。各计数是观察所得，不能保证账单所有模型调用均被计量。
- 配置 `pricingCurrency` USD 或 CNY（默认 USD）；`modelPrices` 为 exact provider/model 的用户单价，每百万未缓存输入/输出，选填缓存读写率；不推断市场价、不混币种、不做自动汇率换算。仅计算与路由、费用率、用量一致的可估算部分，costCoverage 清楚区分 estimated/partial/unknown，不代表供应商账单或预算阻断。
- 执行成功/needs_lead 返回统计。新工具 `multimodel_usage`（无参数）可读当前 live 根 Session 最近一次执行含在途、取消、异常已观察数据；WeakMap 只在内存保存最近一次，不能查询其他会话，重启/关闭后不保留。不保留真实 Session 对象及提示文本、输出内容、源码或凭据；结束解除三个观察监听。原生宿主自己的历史记录仍依其规则保存。
- Lead 的父会话自身规划/调度 Token 不在此计量范围；非本插件启动的模型、真实供应商漏报的计费、阶梯价、折扣和额外服务费等均不计。并发、返工及审核权限边界不改变；依赖的原生观察事件不可用时明确 unknown，不伪造消耗。

### 测试与证据

| 检查 | 真实命令 | 结果 |
| --- | --- | --- |
| 语法 | Node v24.23.0 分别 `--check src/*.js` 的 8 个 JS 文件 | 通过 |
| 全量回归和计量边界 | Node 24 `--test` | **46 项通过、0 失败**（新增 7 项）；定价校验、精确身份/重复事件、两类 native settlement、异常缺失与未知价格、并发归属、零价格、会话隔离 |
| 实际 SDK SessionStore | `test/usage.test.js` 构造真实 SessionStore 和 Session.append | 真实事件创建/attempt/message/释放，模拟模型响应；核对 Worker、两轮审核返工、整体验收、取消及预检失败查询；SDK status/execute/usage schema 均验证成功 |
| 依赖锁 | `npm ci --dry-run --offline --ignore-scripts` | 通过（系统 npm 随 Node22 发出 engine 警告；全部执行测试实用 Node24）；新增已锁定的 Session 与 LLM SDK 直接开发依赖，无新增宿主网络依赖 |
| 打包 | `npm pack --offline --dry-run --ignore-scripts --json` | 通过，12 项文件含 usage.js；未发布 |
| Git 暂存检查 | `git diff --cached --check` | 通过 |
| 真实模型 API/真实账单 | 未执行 | 真实 SDK 事件服务与受控模型响应/用量数值，测试价格和用量均合成；未假称真实收费 |

AI 检查：核对固定 SDK SessionEventMap、BlockAssembler、TokenUsage 分量定义、原生 childId 预留和父会话创建元数据；不依赖已弃用全量 Session 历史读取，模型报告不作为账单。待本人确认：阅读 `src/usage.js`，Node24 回归，真实 DSH 执行授权模型并与原生会话计量、实际服务商价目/账单核对，尤其取消/重试/缓存计费；父会话规划费用另计。

### PR 时间与续接

- 上一 PR [#7](https://github.com/pdker1/dsh-multimodel-supervisor/pull/7) 的真实创建时间 2026-12-10T07:59:09Z（北京时间 15:59:09）。
- F05c 最早新 PR：2026-12-10T08:19:09Z（北京时间 16:19:09）；创建前重新核实三个相关仓库本人全状态 PR、作者、真实时间和 base/head，避免重复或提前创建。
- 本次 PR：[PR #8](https://github.com/pdker1/dsh-multimodel-supervisor/pull/8)，base `p2/f/05b-capability-routing`，head `p2/f/05c-usage-cost`；回读确认 10 项变更文件含 `docs/HANDOFF.md`。
- 本次 GitHub createdAt：2026-12-10T09:14:23Z（北京时间 17:14:23）。
- 下一次最早新 PR 时间：2026-12-10T09:34:23Z（北京时间 17:34:23）。F05c PR 核实成功后开始 F05d。

## F05d — 原生 Web 管理面板

### Git 与范围

- 分支：`p2/f/05d-supervisor-dashboard`；阶梯 base：`p2/f/05c-usage-cost`；最终目标：`main`。
- 基线 SHA：`be00a4fbbfae405c4acdc5a49863517beb982e12`（F05c PR #8 已核实最新提交，本地具有相同真实远端 Git 对象）。
- 实现 SHA（GitHub）：`5296186d2703b60ec48bbc845cad1f9ee30469cd`。
- 本地实现 SHA：`bd155af92775b03fb37aa5e9d6df691274014e17`；实现树 `15cffd97c82f1cd810ee4f9ca95ef0018ffb9d60` 与 GitHub 完全一致。
- 依赖：[F05c PR #8](https://github.com/pdker1/dsh-multimodel-supervisor/pull/8)，阶梯 PR，不直推 main、不合并、不发布。
- 文件：`src/dashboard.js`、`src/index.js`、`client/dashboard.js`、`package.json`、`package-lock.json`、`test/dashboard.test.js`、`test/usage.test.js`、`README.md`、`docs/HANDOFF.md`。

### 功能与边界

- `multimodel_dashboard` 是无参数、无模型调用、无文件写入的只读查询；沿用原生执行依赖范围。每个 live Session 的 WeakMap 仅记最近一次 meter、计划和最终投影，不跨会话、不扫描历史、不保存完整报告。运行中、异常、取消返回保守的未确认或未启动状态。已启动不等于已通过；任务通过数分母为全计划数。
- `src/dashboard.js` 投影版本 1 的角色、任务、尝试、审核结论、成本覆盖等必要字段；单任务最多 6 轮、至多 12 任务、每次最多两条问题和证据（各最多 150 字符，保留原条数）。省略原目标、指令、完整报告、工具参数；常见凭据样式文本脱敏，不是完整 DLP。
- 四个原工具以及新 dashboard 的 `presentCall` / `output.presentationMeta` / `presentResult` 以原生 SDK 保存精简展示数据，原 canonical 数据不变。Web 历史回放使用原生 `block.meta`，旧记录、未知版本、异常数据或调用失败使用明确提示及原生 inspect，非 Web 使用文本展示。
- 真实 0.2.2-rc.5 包契约已核对：`@deepseek-ai/dsh-client-ui-tool` 的 `src/client/contract/slots.ts`、`apply.ts`、`todo-row.tsx` 原生 keyed `tool.call.toolview`（phase、block、toolName、inspect）及 `@deepseek-ai/dsh-tools` 的 `ToolResult.meta`、`output.presentationMeta`；`dsh.client` 声明 Web 平台与 UI 工具依赖，`./client` lazy CJS factory 由宿主注入 React。无额外 Web 服务、网络、写权限或直接控制模型的 UI 操作。
- 角色页显示配置与限制；任务页按批次、状态筛选，查看路由、范围、轮次、审查与整体验收；用量页按模型、角色、任务分组显示已报告 Token、估算费用和覆盖。未知用量/费用不假造零；仍由 DSH profile、原生会话、权限和取消操作进行实际控制。

### 测试与证据

| 检查 | 实际命令或方法 | 结果 |
| --- | --- | --- |
| 语法 | Node v24.23.0 分别 `--check src/*.js client/*.js` | 10 个 JS 文件通过 |
| 全回归 | Node 24 `--test` | **52 项通过，0 失败**，新增 6 项；真实 React SSR 与 test renderer 检查五个 keyed 卡片、选项卡、任务筛选、用量分组、原生 inspect、错误回退及无效记录 |
| 原生 SDK | `test/dashboard.test.js`、`test/usage.test.js` | 真实 `ctx.tools.execute` 生成 canonical 和 meta，真实 SessionStore 事件测试当前运行、取消、成功、会话隔离，SDK schema 通过 |
| 浏览器预览 | Edge headless，真实 client/dashboard.js + React 18 UMD、明确标记合成投影 | 820×830 桌面任务/审核详情、用量界面与 336px 容器窄屏验证；DOM `data-layout="fits"`；Chrome headless 在本机崩溃，改用 Edge 成功。是独立预览而非完整宿主界面。 |
| 依赖 | `npm ci --dry-run --offline --ignore-scripts` | 通过；系统 Node22 npm 引擎警告，实际执行测试采用 Node24 |
| 打包 | `npm pack --offline --dry-run --ignore-scripts --json` | 通过，14 个文件含 `client/dashboard.js`、`src/dashboard.js`，React 测试依赖不会打包 |
| Git | `git diff --cached --check` | 通过 |
| 真实 DSH Web 宿主及模型 API | 待 F05e | 未宣称完整客户端集成、实际模型联网或真实收费已通过 |

AI 检查：核对 pinned SDK 元数据和原生客户端槽契约、状态与数量边界、取消及未知值、凭据文本防护、模型原始输出与展示层隔离、React 卡片的实际渲染和交互。修正窄屏预览验证的浏览器窗口最小宽度问题，并对异常角色类型加入校验。人工确认待办：阅读实现及 README，运行 Node24 回归，在真实 DSH Web 宿主安装本插件、验证原生卡片、刷新历史回放、加载/卸载与实际授权模型的执行/审核演示。

### PR 纪律

- 前一 PR [#8](https://github.com/pdker1/dsh-multimodel-supervisor/pull/8) 的真实创建时间：2026-12-10T09:14:23Z（北京时间 17:14:23）。
- F05d 最早创建 PR 时间：2026-12-10T09:34:23Z（北京时间 17:34:23）；创建前重新核查三仓库本人全部状态 PR、作者、真实创建时间、base/head 和无重复条件。待时间到达后创建核实，未完成前不开始 F05e。
- 本次 PR：[PR #9](https://github.com/pdker1/dsh-multimodel-supervisor/pull/9)，base `p2/f/05c-usage-cost`，head `p2/f/05d-supervisor-dashboard`；回读确认 9 项变更文件含 `docs/HANDOFF.md`。
- 本次 GitHub createdAt：2026-12-10T09:34:52Z（北京时间 17:34:52）。
- 下一次最早新 PR 时间：2026-12-10T09:54:52Z（北京时间 17:54:52）；F05d PR 核实成功后开始 F05e。

## F05e — 可复现包验收、安装卸载步骤与交付

### Git 与范围

- 分支：`p2/f/05e-final-acceptance`；阶梯 base：`p2/f/05d-supervisor-dashboard`；最终目标 `main`。
- 基线 SHA：`ae1c2fb11a93419353e36efd4df61ed24d72439d`（已核实 F05d PR #9 更新后的真实远端 Git 对象）。
- 实现 SHA（GitHub）：`a0d66de53996bf7ffe857863502f816e47786f93`。
- 本地实现 SHA：`0d2c7a8e232e76d5f97f6fde6d5e02b17b35edc9`；实现树 `24518cfe070486119acfbef48129555d20a226f4` 与远端完全一致。
- 依赖：[F05d PR #9](https://github.com/pdker1/dsh-multimodel-supervisor/pull/9)，不直推或合并 main、不发布 npm。
- 文件：`.gitignore`、`README.md`、`package.json`、`docs/ACCEPTANCE.md`、`examples/demo-plan.json`、`scripts/verify-bundle.mjs`、`scripts/verify-profile.ps1`、`scripts/test-profile-fixture.ps1`、`scripts/fixtures/profile-cli.mjs`、`test/demo-plan.test.js`、`docs/HANDOFF.md`。

### 交付与真实验证范围

- `npm run verify:bundle` 离线执行实际 npm pack、检查 16 个文件白名单及实际 tar 条目、解包后的 host/client exports、版本与 patch；以真实 SDK 调用压缩包中的 ping/status/plan 和卸载，使用真实 React SSR 验证包内 client lazy factory 注册五张卡片。验收目录唯一、保留证据、不接触真实 DSH_HOME、不请求模型；`fullDshHost` 与 `realModelApi` 明确为 `not_run`。压缩包包含 README、最终验收指南、角色与任务示例、原生 host/client 代码，不含开发脚本、测试、依赖缓存或凭据。
- `scripts/verify-profile.ps1` 使用已安装、可信的精确版本 DSH CLI 和已有 pnpm 离线缓存，唯一隔离 DSH_HOME，实际 profile dump/add/dump/remove/dump 操作规划，核对 manifest 与组合配置，恢复进程变量；无自动全局宿主安装、版本豁免、安装脚本、在线下载或模型调用。不自动删除证据，不操作用户现有 profile。
- `scripts/test-profile-fixture.ps1` 使用明确标记的本地 CLI 测试替身，验证脚本命令参数、离线设置、安装/卸载状态、错误 DSH 版本拒绝及进程环境恢复。修复 PowerShell `$HOME` 只读变量冲突。替身测试不构成真实 CLI 安装成功证据。
- `examples/demo-plan.json` 提供两个前后依赖任务：编码/测试安全整数加法与文档；真实规划器验证 `auto` 根据示例能力选两个不同 Worker，先代码通过审核再编写文档；未执行任务、未编造模型结果。`docs/ACCEPTANCE.md` 提供安装卸载、真实宿主、模型授权、审核返工、取消、Web 回放、账单对照及人工签收步骤。

### 实际测试与证据

| 检查 | 实际命令/环境 | 结果 |
| --- | --- | --- |
| 语法 | Node v24.23.0 `npm run check`（11 个 JS/MJS）、另 `node --check scripts/fixtures/profile-cli.mjs`；PowerShell Parser 两个 PS1 | 全部通过 |
| 回归 | Node 24 `--test` | **53 项通过，0 失败**（新增示例 plan 路由和批次测试） |
| 压缩包 | `npm run verify:bundle`，offline、ignore-scripts | 通过，16 个文件，真实 SDK ping/status/plan + unload、真实 React SSR；最终实际包 `dsh-multimodel-supervisor-0.1.0.tgz`，sha512 `jHP6Z90BDZRrpSKulVCZQO/2Tk/RgeibSYQMgu3NGJDWMZ2I9OemG/YLESCLY5gZBMwHtyGojNpFK5A9s0Cjaw==`；开发环境 `.acceptance/bundle-QkMCMG/`，不提交二进制包 |
| 隔离 profile 脚本 | `scripts/test-profile-fixture.ps1 -BundlePath <实际包> -NodeCommand <Node24>` | 明确 CLI 测试替身，6 步安装/卸载流转 + 不兼容版本拒绝 + 环境变量恢复，通过；未运行真实 DSH |
| lockfile 核对 | `npm ci --dry-run --offline --ignore-scripts --no-audit --no-fund` | 通过；系统 npm 运行 Node22 引擎告警，JS 执行实际 Node24 |
| Git | `git diff --cached --check` | 通过 |
| 固定宿主包 | `npm view` 与 `npm pack @deepseek-ai/dsh@0.2.2-rc.5` | 真实包元数据和 536 文件打包可读，检查 `src/args.ts`、`src/plugin.ts`、`src/dump-config.ts` 的参数与行为；不代表成功安装宿主 |
| 完整 DSH CLI / Web 宿主 / 实际模型请求 | 尝试隔离宿主 npm install | **阻塞，未通过**：安全审查中止，安装期间触发与项目无关的遥测请求，数据来源范围未明确。未绕过中止、未在现有 profile 安装；未检测到可用 dsh 命令及环境中的模型 API 配置，未请求或使用凭据；真实模型和实际收费均未验证。 |

AI 检查：核对官方 pinned 宿主包 CLI 源码及 [安装文档](https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/publish)，包边界、实际解包和宿主 SDK 卸载、Web 入口 SSR、示例规划、脚本隔离与错误版本安全边界；实际模型/完整宿主验证作为未完成项，明确区分替身和真实测试。人工审查待办：用户确认可信 DSH 安装或在核实遥测来源、数据范围后授权安装；已授权模型及预算、空演示工作区、真实 DSH Web 加载与卸载、数据回放、真实多模型协作和审批证据、用量对账。完成后人工签收，合并和发布仍需用户明确决策。

### PR 时间与续接

- 前一 PR [#9](https://github.com/pdker1/dsh-multimodel-supervisor/pull/9) 真实创建于 2026-12-10T09:34:52Z（北京时间 17:34:52）。
- F05e [PR #10](https://github.com/pdker1/dsh-multimodel-supervisor/pull/10) 于 2026-12-12T11:01:45Z 创建（北京时间 19:01:45），已超过最早允许时间 2026-12-10T09:54:52Z。创建前已核查三个仓库的全部状态 PR。回读确认作者 pdker1、base `p2/f/05d-supervisor-dashboard`、head `p2/f/05e-final-acceptance` 和 11 个变更文件，含本交接记录。
- 2026-12-12 复验通过 53 项测试。实际压缩包在 `.acceptance/bundle-QztxxR/`，16 项文件及 SHA-512 与上次一致。CLI 替身验证了安装、卸载、错误版本拒绝和环境恢复。未重试受阻的宿主安装，未调用真实模型 API。
- 如有后续 PR，本次记录对应的最早时间为 2026-12-12T11:21:45Z（北京时间 19:21:45），届时仍需核查最新记录。

### 2026-12-15 真实宿主复验（更新此前的安装阻塞记录）

- 用户确认安装风险后，在项目独立目录中安装 Node 24.23.0、DSH 0.2.2-rc.5 和 pnpm 10.33.0。限制 npm 只读官方 registry，核对锁文件中的 742 项来源和 SHA-512 字段，禁用安装脚本，设置 DSH_TELEMETRY_DISABLED=1。未修改系统 Node、全局 PATH 或用户已有 profile。
- 真实 CLI 暴露三个问题。Windows 拒绝 pnpm 跨目录注册链接，改为 profile 内存储和复制模式。pnpm 10 的 remove 拒绝 --ignore-scripts，改为沿用环境变量。卸载最后一个包会移除 dependencies 字段，检查逻辑和测试替身均已修正。
- 真实 verify-profile.ps1 的版本检查、初始化、安装、组合配置核验、卸载与移除后配置核验全部通过。pnpm 提示 profile 未单独安装两个 peer，已验证插件与宿主能解析到同一份 dsh-tools 和 schemastery。测试替身和 53 项自动测试均通过。
- 真实 Web 宿主仅监听 127.0.0.1，认证首页及包含 multimodel_dashboard、multimodel_execute 和 tool.call.toolview 的客户端脚本均返回 HTTP 200。未验证真实模型会话里的操作与历史回放。没有使用 API 密钥或调用付费模型。
- 更新文档后重新打包，16 个文件，SHA-512 为 `ZvA2l1sDYED26eenaypK5tslRSFrkVn8IPevTvFUai81p0UirO6meLP+31JsTtb9Jk8oAGHorrn/6zM48RSKxQ==`。实包 SDK 及 React SSR 验收、真实 CLI 六步复验通过。剩余人工项目见 docs/ACCEPTANCE.md。
