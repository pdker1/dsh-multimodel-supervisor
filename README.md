# dsh-multimodel-supervisor
DeepSeek Harness multi-model collaboration, independent review and supervised execution.

## 多模型监工

目标：主模型拆解任务，小模型执行，强模型独立审查；审核拒绝后自动返工，并支持受控并行、智能模型选择、成本记录和可视化管理。

**当前阶段 F05b：按任务类型和难度选择配置中的执行模型。** F01–F05a 的工具入口、规划、执行、审查、有限返工和受控并行继续可用；Lead 可显式指定 Worker，也可让插件根据声明能力确定性地自动选择，并在预览及执行结果中查看选择依据。

### 适用版本

- DeepSeek Harness `0.2.2-rc.5`（锁定 SDK 对应版本，其他版本待验证）
- Node.js ≥ 24.9.0

本地开发和测试：

```powershell
npm ci
npm run check
npm test
```

宿主在安装此目录后，开启会话并明确请求「调用 multimodel_ping」，预期工具返回：

```json
{"status":"loaded","plugin":"multimodel-supervisor","targetHost":"0.2.2-rc.5"}
```

真实客户端安装与完整模型 API 演示会按验收步骤单独验证。F01 的 ping 与 F02 的预览不需要 API Key、不会触发子任务或读写工作区；F03 的执行工具通过宿主使用已配置的模型和工作区权限。

### 配置角色和预览计划

将 [模型角色示例](examples/model-roles.patch.yml) 中的配置条目合并到当前 DSH profile 的 `cordis.patch.yml`，保留原有条目。示例 ID 都是占位符，请替换为你在 DSH 模型设置中实际配置的 provider/model。

- Lead：指定强模型。
- Worker：可以配置多种较小的模型，按唯一小写别名分配任务；`lead`、`reviewer`、`auto` 为保留别名。
- Reviewer：默认使用 Lead 的模型路由；配置另一组 provider/model 时使用独立强模型路由。
- Worker 的模型路由不得与 Lead 或 Reviewer 相同。`maxTasks` 默认 6，可配置为 1–12。
- `maxRevisions` 默认 2，可配置为 0–5；按每项任务计算额外返工次数（默认最多执行 3 次，包括首次执行）。设为 0 禁用自动返工；主模型不能从工具入参增加额度。
- `maxParallel` 默认 2，可配置为 1–4，限制每批同时启动的 Worker 数量；设为 1 强制串行。无显式分组的原有任务仍串行，模型不能从工具入参提高并发上限。原生 DSH 子智能体容量限制仍然有效。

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

### 取消、异常和隐私边界

- 取消时停止安排新任务/返工/审核；将取消传递到同批次所有 Worker，等待已启动的 activation 句柄释放完毕才退出并解除执行锁。即使模型结果尚未返回，也不会报告虚假的通过状态。实际停止及资源回收依赖宿主原生接口，若宿主创建或释放卡住，插件不能保证即时终止。失败或取消不会自动回滚文件；Lead 必须检查部分产物。
- 路由预检和执行/审核异常返回通用原因，不复制原始模型或连接异常；未知 stopReason 不直接回显。
- 在插件校验的角色、计划与结构化报告数据中拦截常见疑似凭据格式（私钥头、API Token、Bearer 等），拦截后不继续转发或回显该数据，不自动返工。只向用户在 DSH 会话中授权的配置模型传递必要任务及交接内容，不新增网络接口。如为真实密钥请先撤换并清理，不要把密钥放入任务。
- 此检测并非完备的数据防泄漏系统：不会扫描实际文件、原始会话、其他工具输出或所有敏感信息，也无法清除已经进入原生 DSH 会话或已经发到授权模型的数据。各模型服务的数据处理策略及宿主权限仍由用户选择并负责。返工范围与只读审查是提示约束，不额外创建硬权限隔离。

注意：执行工具只在 `subagents`、`sessionProjections` 及 `llm` 服务可用时注册，所有调用沿用 DSH 原生权限/沙箱。Reviewer 被明确要求检查真实产物、独立验证、仅审查不修改；这些提示不是独立的写权限沙箱，审核结论是模型判断及其提交的证据，不能保证绝对正确。当前测试使用真实 SDK 以及可控的模型执行测试替身，真实模型 API 端到端验证仍待最终演示。

### 开发步骤（后续功能各自独立验收）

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
