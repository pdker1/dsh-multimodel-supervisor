# 多模型监工 · DSH Multi-Model Supervisor

DeepSeek Harness 原生插件。主模型把需求拆成可验收的任务，执行模型在工作区完成任务，审查模型在独立会话中检查产物。插件记录每轮交接、审查结果和模型用量。

[安装与验收](docs/ACCEPTANCE.md) · [角色配置示例](examples/model-roles.patch.yml) · [双 Worker 示例计划](examples/demo-plan.json) · [交接记录](docs/HANDOFF.md)

## 要解决的问题

以开发 Python 计算器为例，用户希望把实现和测试交给执行模型，同时要求有人检查除零处理是否正确。手动切换模型时，用户需要来回复制需求、代码和修改意见。插件将这段流程放进同一份计划，每项任务都带有范围和验收条件。

| 角色 | 工作内容 | 计算器示例 |
| --- | --- | --- |
| Lead 主模型 | 拆解任务，确定顺序和验收条件 | 先实现四则运算，再编写测试 |
| Worker 执行模型 | 在指定范围内工作，报告产物、验证结果和阻塞项 | 实现 `divide`，运行单元测试 |
| Reviewer 审查模型 | 在独立会话中核对产物和证据，给出结论 | 检查除数为零时的异常类型与测试覆盖 |

Reviewer 可与 Lead 使用同一型号。Worker 必须使用不同的模型路由。默认每项任务最多返工两次，只有明确且可执行的修改意见才触发返工。

```mermaid
flowchart TD
    A["主模型提交计划"] --> B["插件检查授权与分工"]
    B -->|通过| C["执行模型完成任务"]
    C --> D["独立审查"]
    D -->|需修改且有剩余额度| C
    D -->|通过| E{"还有任务吗"}
    E -->|有| C
    E -->|无| F["整体验收并汇总用量"]
    D -->|未通过且无法返工| G["停止并报告原因"]
    B -->|未通过| G
```

## 课堂演示

先按[验收指南](docs/ACCEPTANCE.md)安装插件，在 DSH 中配置角色，并在原生 Subagent 模型选择中授权 Worker 和 Reviewer。**保存授权后新建对话**，选择与 Lead 一致的模型。旧会话不会补录新授权。

在空白测试目录中，依次向 DSH 发送下面三条请求。示例采用手动分配，将 `general` 换成实际 Worker 别名。

1. **检查环境**　请调用 `multimodel_ping` 和 `multimodel_status`，列出插件状态与三个角色。
2. **只看计划**　请调用 `multimodel_plan`，让 general 先创建支持四则运算和除零异常的 calculator.py，再用 unittest 编写并运行测试。只预览，不执行。
3. **执行与核验**　请把刚才的原始计划参数交给 `multimodel_execute`，由 general 完成任务，Reviewer 独立审查。失败时保留错误，不接管编码。随后调用 `multimodel_dashboard` 和 `multimodel_usage`，展示审查结果、实际调用次数和用量。

第三步会写入工作区，并可能产生模型费用。演示时打开生成的文件，运行 `python -m unittest discover -s tests -v` 核对结果。若没有触发返工，按实际记录展示即可。

| 观察结果 | 能确认什么 |
| --- | --- |
| `loaded` / `ready: true` | 插件已加载、角色配置完整。模型可用性和会话授权仍需执行预检 |
| `preview` | 已生成任务计划，尚未启动子模型 |
| `activations: 0` | 没有启动子会话。检查执行错误、模型路由和新会话授权 |
| 审查记录、用量与测试输出 | 分别核对审查结论、调用情况和产物行为。缺失的用量或价格不能按零成本计算 |

## 安装与开发

### 适用版本

- DeepSeek Harness `0.2.2-rc.5`（锁定 SDK 对应版本，其他版本待验证）
- Node.js ≥ 24.9.0

本地开发和测试：

```powershell
npm ci
npm run check
npm test
npm run verify:bundle
```

`verify:bundle` 实际打包、解包并验证压缩包中的 host/client 入口，使用本地已安装的真实 SDK 完成 ping/status/plan、卸载及 React SSR；不联网、不调用模型、不修改宿主配置。成功输出本地 `.acceptance/` 压缩包路径。更多安装/卸载步骤、可复现真实模型演示及未完成的人工验收项见 [最终验收指南](docs/ACCEPTANCE.md)。完整 DSH CLI 及模型 API 测试不能由 SDK 或浏览器合成数据测试替代。

宿主在安装此目录后，开启会话并明确请求「调用 multimodel_ping」，预期工具返回：

```json
{"status":"loaded","plugin":"multimodel-supervisor","targetHost":"0.2.2-rc.5"}
```

F01 的 ping 与 F02 的预览不需要 API Key、不会触发子任务或读写工作区；F03 的执行工具通过宿主使用已配置的模型和工作区权限。

### 配置角色和预览计划

将 [模型角色示例](examples/model-roles.patch.yml) 中的配置条目合并到当前 DSH profile 的 `cordis.patch.yml`，保留原有条目。示例 ID 都是占位符，请替换为你在 DSH 模型设置中实际配置的 provider/model。

- Lead：指定强模型。
- Worker：可以配置多种较小的模型，按唯一小写别名分配任务；`lead`、`reviewer`、`auto` 为保留别名。
- Reviewer：默认使用 Lead 的模型路由；配置另一组 provider/model 时使用独立强模型路由。
- Worker 的模型路由不得与 Lead 或 Reviewer 相同。`maxTasks` 默认 6，可配置为 1–12。
- `maxRevisions` 默认 2，可配置为 0–5；按每项任务计算额外返工次数（默认最多执行 3 次，包括首次执行）。设为 0 禁用自动返工；主模型不能从工具入参增加额度。
- `maxParallel` 默认 2，可配置为 1–4，限制每批同时启动的 Worker 数量；设为 1 强制串行。无显式分组的原有任务仍串行，模型不能从工具入参提高并发上限。原生 DSH 子智能体容量限制仍然有效。
- `pricingCurrency` 为 USD（默认）或 CNY，`modelPrices` 缺省为空。只输入自己服务商的真实单价（每百万 Token），插件不自动查询或猜测价格。

调用 `multimodel_status` 检查角色配置。它返回的 `ready` 仅表示本插件配置齐全，不证明模型服务在线。

### 模型能力与自动路由

在每个 Worker 的配置中可以添加：

| 配置字段 | 含义 |
| --- | --- |
| `capabilities` | 支持的任务类型列表，允许 coding（编码）、testing（测试）、research（资料研究）、documentation（文档）、analysis（分析）、general（通用）。默认空数组，即不参加自动路由，手动模式继续可用。general 不是所有类型的通配符。 |
| `maxDifficulty` | 声明可承担的最高难度：simple、standard（默认）、complex。 |
| `priority` | 同一适配难度等级内的用户偏好，整数 0–100，越小越优先，默认 50。 |

例如配置中可设一个轻量 coding Worker 为 simple、另一个 coding Worker 为 standard；资料或文档 Worker 则配置对应类型。能力、难度和偏好均为用户声明，并非从模型名称、参数规模、实时表现或市场价格推断。

Lead 根据用户需求判断任务类型与难度，将任务的 `worker` 设为 `"auto"`，并明确提供 `taskType` 与 `difficulty`。例如 `"worker": "auto", "taskType": "coding", "difficulty": "simple"`。路由先筛选任务类型匹配且最高难度足够的配置 Worker，再从小到大排列最高难度，从低到高排列 priority，最后按配置顺序稳定排序并选第一项；没有适配模型则拒绝计划，交给 Lead 拆解或调整。不会为了低价格或快速度而虚报能力，也不会把 Lead/Reviewer 自动当作 Worker。

旧版显式指定别名的计划不需要分类字段。如果同时提供任务类型及难度，显式指定的 Worker 也必须满足声明能力，不能绕过校验。自动模式与带分类的手动模式都必须填写两个分类字段；不识别的标签、超限或错误配置均会拒绝。

预览中的 `worker` 是选出的实际路由（id/provider/model），`routing` 显示 manual/auto、已分类时的任务类型、难度及按规则排序的候选别名、选择理由；候选列表只表示**配置适配**，不是已授权或在线列表。应先核实预览，再将相同原始参数传给执行工具；配置发生变化时重新预览。执行前仍会预检所有实际使用的模型及 Reviewer 的 DSH 会话授权和路由；已选模型不可用或未授权时停止整个计划，绝不静默替换为其他模型。返工继续使用已选 Worker，独立审核模型不受路由规则改变。

再调用 `multimodel_plan` 预览任务，入参示例：

```json
{
  "goal": "实现计算函数并检查边界",
  "acceptance": "函数正确，测试通过",
  "tasks": [
    {
      "title": "实现",
      "instruction": "编写计算函数",
      "scope": "src/calc.js",
      "criteria": "正常输入与空输入均符合约定",
      "worker": "code"
    }
  ]
}
```

成功时返回 `status: "preview"`、按顺序分配的实际角色路由、每项 `routing` 和 `batches`（预定的执行批次）；缺少必须字段、未知别名、超限或冲突的模型配置将报错。若希望自动选择模型，可将示例中的 worker 改为 auto 并增加任务类型和难度字段。

### 显式独立任务并行

若任务已确认没有相互依赖，且读写文件及共享资源都已明确，可将相邻任务置于同一 `parallelGroup`，同时提供完整的 `readPaths` 和 `writePaths`，例如：

```json
{
  "goal": "按照规格实现两个独立的小模块",
  "acceptance": "两个模块均符合规格",
  "tasks": [
    {
      "title": "实现模块 A",
      "instruction": "阅读规格，只实现模块 A",
      "scope": "src/a.js",
      "criteria": "符合模块 A 的接口约定，只修改声明文件",
      "worker": "code",
      "parallelGroup": "modules",
      "readPaths": ["docs/spec.md"],
      "writePaths": ["src/a.js"]
    },
    {
      "title": "实现模块 B",
      "instruction": "阅读规格，只实现模块 B",
      "scope": "src/b.js",
      "criteria": "符合模块 B 的接口约定，只修改声明文件",
      "worker": "research",
      "parallelGroup": "modules",
      "readPaths": ["docs/spec.md"],
      "writePaths": ["src/b.js"]
    }
  ]
}
```

- 每个分组必须连续；两组或未分组任务之间存在顺序屏障。超过并发上限的组按原顺序拆批，全部声明在启动任何任务前校验。
- 两项只读同一路径允许并行；写与写、写与读在相同路径、大小写变体或者祖先/子路径重叠时拒绝计划。不要把依赖前序产物的任务放在同组。
- 路径声明必须是明确的工作区相对路径，使用 `/`；并行模式保守限制为 ASCII 字母、数字、点、连字符和下划线，不接受根目录、通配符、绝对路径、`.` / `..`、Windows 设备名、短名别名、ADS 或歧义路径。读写数组都必须显式提供，至少有一项路径。
- 如果可能涉及符号链接、硬链接、同名别名、构建缓存、包管理器、Git 操作、数据库、网络服务或其他共享可变资源，或者无法事先明确依赖，应当不分组、保持串行。这里只检查声明路径的词法重叠，不扫描实际文件、解析链接或创建隔离工作区；不保证模型绝不越界。实际文件权限仍由宿主控制。
- 插件实例同时只允许一个活动执行计划，避免不同主会话经该插件并发写同一工作区；不能阻止宿主的其他工具、插件或外部进程修改文件。

### 原生执行与任务交接

1. 在 DSH 中启用原生 Subagent（spawn）并配置允许子模型选择的名单，加入所有实际使用的 Worker 路由以及 Reviewer 路由（若 Reviewer 默认使用 Lead，则也将 Lead 路由加入名单）。DSH 0.2.2-rc.5 把名单保存到新会话，因此调整后需开启新会话。
2. 主会话选择配置中的 Lead 模型。使用 `multimodel_status` / `multimodel_plan` 确认角色和范围。
3. 明确要求执行后，让主模型使用相同的 goal、acceptance、tasks 调用 `multimodel_execute`。
4. 插件先核实全部分组、根会话身份、主模型路由、会话授权中的 Worker 和 Reviewer、spawn 的独立上下文能力和全部模型配置，然后逐批启动执行模型。一个批次的 Worker 可并行启动，收到的都是之前已经通过审核的批次的报告，不会提前接收同批其它 Worker 的未审查报告。每个 Worker 通过结构化输出提交实际产物、验证和未解决问题。宿主容量不足时不绕过限制，当前批次失败并交回 Lead。
5. 所有已启动 Worker 结束并释放各自 activation 后，按任务原顺序独立审核和返工。只有整批每项任务均获得有效 `approved` 结论、提供独立证据、问题列表为空且 Worker 没有阻塞，才开始后续批次；交接按原计划顺序而非模型完成顺序。如果 Worker 失败，则等待同批已启动 Worker 清理后停止整批；如果某项审核失败，剩余候选保留为未审核，不再启动后续批次。
6. Reviewer 返回有效的 revise 且仍有返工额度时，使用同一 Worker 路由开启新会话，携带原任务范围、上一轮报告和独立审核问题，仅修正列出的缺陷；随后开启新 Reviewer 会话复核。blocked、无效审核、执行异常、权限不足、疑似凭据或额度耗尽时停止，不自动重试。
7. 全部任务通过后，额外启动一次独立 Reviewer 会话核对整体目标和跨任务问题，即使只有一个任务也会执行这一关。整体审核未通过时，将问题交回 Lead，不自动扩大返工范围。

返回：

- `status: "approved"`：每项审核及最终整体验收给出符合证据规则的通过结论（`reviewRequired: false`）。
- `status: "needs_lead"`：工作或审核未通过、证据不足、存在阻塞或整体验收失败（`reviewRequired: true`）；停止剩余任务并将问题交回主模型。
- 每项结果的 `attempts` 按顺序记录每轮 `attempt`、执行会话 `sessionId`、独立审核会话 `reviewSessionId`、结构化报告与审核结论、状态及失败原因；任务顶层字段保留最后一轮结果、`routing`、实际 `worker` 和所属 `batchId`。总体记录 `maxRevisions`、`maxParallel`、预定 `batches` 和 `integration`（若已执行）。审核未通过的候选报告不会交给后续任务；尚未启动的批次仅出现在计划中。
- 正常或未通过的执行结果包含 `usage` 计量快照；取消或异常后也可在同一个仍打开的主会话调用 `multimodel_usage` 查询最近执行的统计。

### Token 用量与成本

计量使用 DSH 0.2.2-rc.5 原生 `session/created`、`session/event`、`session/disposed` 事件，其 `assistant/message.data.usage` 是模型适配器报告的用量；失败或重试的 `assistant/attempt` 使用该次流的最后一个 usage 记录，同一消息内嵌的 usage 流不会再重复累计。每次原生 Worker、Reviewer、返工和最终审核启动前保留独立子 Session ID，仅捕获属于当前计划的新创建子 Session，核对父会话、来源、非继承上下文与身份，忽略其他会话及重复事件。插件计量不记录提示、报告源码、模型文本或 API 凭据，也不读取历史会话文件。

- 调用 `multimodel_usage`（无参数）获取当前主会话最近的执行。未执行返回 found=false；运行中可读取已收到的快照，具体取决于宿主是否允许工具并发调用；取消或失败也保留已观察到的数据（保持部分覆盖标记）。仅内存保存最近一份，不支持跨会话查账或重启持久化。
- `totals` 总结、`byRole` 按 worker/reviewer/integration、`byModel` 按请求的 provider/model、`byTask` 按任务汇总执行和返工审核（最终整体验收单列在 integration 角色）、`activations` 按子会话、任务 ID、返工轮次和状态。若实际消息来源或尝试的原生 request/header 无法确认与请求路由一致，则增加 routeUnverifiedCalls，不计该次费用。
- `observedCalls` 统计捕获的原生模型尝试/消息结算事件，而非 API 请求计费台账；`reportedCalls` 是具有合法 Token 计数的事件数，`missingUsageCalls` 为已观察但缺失或非法用量的事件。没有观察到有效用量时省略 tokens、费用字段，不把缺失误显示为 0。
- `tokens` 分别统计已报告的 uncached input、output、cache read、cache write、reasoning（可选详情，不重复计价）、accountedTokens（已报告的输入、输出及缓存计数之和）。仅当所有有效用量事件都有 SDK 的精确 totalTokens 时才提供聚合 totalTokens；即使提供，也仅覆盖观察到的用量。
- `usageCoverage` 分为 reported（所有已启动子会话正常完成、已观察到创建/释放及所有观察到的结算事件均有用量）、partial（部分、不完整、取消或异常）、unknown（没有有效用量）。reported 不等于账单完整：宿主或服务商可能没有提供全部计费事件。主模型 Lead 的规划、调用本工具的父会话自身消耗及其他未纳入的模型调用不包含在该统计中。

价格表中的每一项需提供已配置 Worker 或 Reviewer 的 exact provider/model、`inputPerMillion`（未缓存输入）和 `outputPerMillion`（输出）；可选 `cacheReadPerMillion`、`cacheWritePerMillion`。统一计价币种，允许明确的零单价；未配置的价格不视为零。示例配置文件的价格结构是占位模板，请按实际服务商账单填值。

估算公式：（未缓存输入 × 输入单价 + 输出 × 输出单价 + 缓存读 × 读单价 + 缓存写 × 写单价）÷ 1,000,000。仅计入路由已确认、需要的单价齐全且已报告计数一致的调用；`estimatedCost` 仅代表可估算部分，`pricedCalls` 表示估算覆盖的事件数，`costCoverage` 为 estimated / partial / unknown。SDK 未报告精确总计时费用仅为已知计数估算，覆盖标为 partial。以双精度浮点估算，不包含额外服务费、阶梯价及折扣，不是实际扣款或硬预算上限。真实价格和账单应以使用的服务商为准。

### Web 管理面板（F05d）

在支持本插件客户端模块的 DSH Web 界面，请求主模型「调用 `multimodel_dashboard` 查看本会话管理面板」。该工具无入参、无模型调用、无文件写入，只读当前会话的角色配置与最近一次执行的观察数据。新增原生 `tool.call.toolview` 卡片：

- **模型角色**：Lead、Worker、Reviewer 实际配置路由、能力、并行与返工上限；配置有效不等于 API 已连通。
- **任务与审核**：任务按批次排列，显示任务范围与路由，按状态筛选，展开执行/独立审核轮次、摘要及有限问题/证据，显示最终整体验收。取消或尚未完成的任务不推断为已通过。
- **用量与成本**：已报告 Token、估算费用及覆盖状态，按模型、角色、任务查看；未知用量或未知价格不显示为零。
- `multimodel_status`、`multimodel_plan`、`multimodel_execute`、`multimodel_usage` 也拥有对应原生卡片，保存版本化精简 `presentationMeta` 供原生结果记录回放；旧记录、失败或不支持的元数据回退到提示和宿主原生记录入口。非 Web 客户端使用文本展示，原工具的 canonical 结果保持兼容。

客户端入口 `./client` 使用 DSH 0.2.2-rc.5 的 `dsh.client` 模块及 `@deepseek-ai/dsh-client-ui-tool` 原生插槽，沿用宿主 React 和主题，并不创建额外网页服务。面板不编辑配置、不发起执行、不批准工具权限、不取消任务；仍从 profile、会话命令和 DSH 原生操作完成这些动作。只保留当前 live 会话最近一次执行的内存快照；不扫描历史会话、不保存完整任务报告。展示层仅限必要字段、长度和条数，凭据样式文本脱敏，具体完整记录仍由原生 DSH 管理。不是完整 DLP。

已采用真实 React 组件、真实 SDK、受控模型替身及合成数据浏览器预览验证；已在 DSH Web 宿主验证页面和客户端脚本，真实模型调用和会话内卡片交互待验收。参考 [工具编写](https://deepseek-harness.github.io/deepseek-harness/en/reference/cookbook/adding-a-tool) 与 [客户端模块](https://deepseek-harness.github.io/deepseek-harness/en/reference/subsystems/client-modules)。

### 取消、异常和隐私边界

- 取消时停止安排新任务/返工/审核；将取消传递到同批次所有 Worker，等待已启动的 activation 句柄释放完毕才退出并解除执行锁。即使模型结果尚未返回，也不会报告虚假的通过状态。实际停止及资源回收依赖宿主原生接口，若宿主创建或释放卡住，插件不能保证即时终止。失败或取消不会自动回滚文件；Lead 必须检查部分产物。
- 路由预检和执行/审核异常返回通用原因，不复制原始模型或连接异常；未知 stopReason 不直接回显。
- 在插件校验的角色、计划与结构化报告数据中拦截常见疑似凭据格式（私钥头、API Token、Bearer 等），拦截后不继续转发或回显该数据，不自动返工。只向用户在 DSH 会话中授权的配置模型传递必要任务及交接内容，不新增网络接口。如为真实密钥请先撤换并清理，不要把密钥放入任务。
- 此检测并非完备的数据防泄漏系统：不会扫描实际文件、原始会话、其他工具输出或所有敏感信息，也无法清除已经进入原生 DSH 会话或已经发到授权模型的数据。各模型服务的数据处理策略及宿主权限仍由用户选择并负责。返工范围与只读审查是提示约束，不额外创建硬权限隔离。

注意：执行工具只在 `subagents`、`sessionProjections` 及 `llm` 服务可用时注册，所有调用沿用 DSH 原生权限/沙箱。Reviewer 被明确要求检查真实产物、独立验证、仅审查不修改；这些提示不是独立的写权限沙箱，审核结论是模型判断及其提交的证据，不能保证绝对正确。当前测试使用真实 SDK 以及可控的模型执行测试替身，完整的真实模型流程需要在目标环境中另行验证。

### 开发阶段与功能索引

| 步骤 | 功能 |
| --- | --- |
| F01 | 原生插件入口、最小可调用工具与冒烟测试 |
| F02 | 主模型、执行模型和审查模型配置及任务输入校验 |
| F03 | 原生子智能体执行与任务交接 |
| F04a | 独立审核与证据门禁 |
| F04b | 自动返工、取消、异常与隐私边界 |
| F05a | 无冲突任务的受控并行 |
| F05b | 按能力和任务类型的模型路由 |
| F05c | Token 用量和成本记录 |
| F05d | 可视化角色/任务/审核管理 |
| F05e | 可复现安装卸载、真实宿主演示、最终验收与交接 |

参考 [DeepSeek Harness 官方工具教程](https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/tool)、[官方 Bundle 打包教程](https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/publish)、[dsh-find-plugin](https://github.com/awesome-dsh-plugin/dsh-find-plugin)。交接记录见 `docs/HANDOFF.md`。
