# dsh-multimodel-supervisor
DeepSeek Harness multi-model collaboration, independent review and supervised execution.

## 多模型监工

目标：主模型拆解任务，小模型执行，强模型独立审查；审核拒绝后自动返工，并支持受控并行、智能模型选择、成本记录和可视化管理。

**当前阶段 F04b：有上限的自动返工、取消、异常与隐私边界。** F01–F04a 的入口、预览、原生执行和独立审核继续可用；只有 Reviewer 给出有效且包含可处理问题的 revise 结论时，才会在原任务范围内自动返工并重新审查。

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
- Worker：可以配置多种较小的模型，按唯一小写别名分配任务。
- Reviewer：默认使用 Lead 的模型路由；配置另一组 provider/model 时使用独立强模型路由。
- Worker 的模型路由不得与 Lead 或 Reviewer 相同。`maxTasks` 默认 6，可配置为 1–12。
- `maxRevisions` 默认 2，可配置为 0–5；按每项任务计算额外返工次数（默认最多执行 3 次，包括首次执行）。设为 0 禁用自动返工；主模型不能从工具入参增加额度。

调用 `multimodel_status` 检查角色配置。它返回的 `ready` 仅表示本插件配置齐全，不证明模型服务在线。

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

成功时返回 `status: "preview"` 和按顺序分配的实际角色路由；缺少必须字段、未知别名、超限或冲突的模型配置将报错。

### 原生执行与任务交接

1. 在 DSH 中启用原生 Subagent（spawn）并配置允许子模型选择的名单，加入所有实际使用的 Worker 路由以及 Reviewer 路由（若 Reviewer 默认使用 Lead，则也将 Lead 路由加入名单）。DSH 0.2.2-rc.5 把名单保存到新会话，因此调整后需开启新会话。
2. 主会话选择配置中的 Lead 模型。使用 `multimodel_status` / `multimodel_plan` 确认角色和范围。
3. 明确要求执行后，让主模型使用相同的 goal、acceptance、tasks 调用 `multimodel_execute`。
4. 插件先核实根会话身份、主模型路由、会话授权中的 Worker 和 Reviewer、spawn 的独立上下文能力和全部模型配置，然后顺序启动执行模型。每个 Worker 通过结构化输出提交实际产物、验证和未解决问题。
5. 每项候选产物由单独开启的 Reviewer 会话检查。只有获得有效 `approved` 结论、提供独立证据、问题列表为空且 Worker 没有阻塞，才开始后续任务；后续任务收到已通过审核的前序报告。
6. Reviewer 返回有效的 revise 且仍有返工额度时，使用同一 Worker 路由开启新会话，携带原任务范围、上一轮报告和独立审核问题，仅修正列出的缺陷；随后开启新 Reviewer 会话复核。blocked、无效审核、执行异常、权限不足、疑似凭据或额度耗尽时停止，不自动重试。
7. 全部任务通过后，额外启动一次独立 Reviewer 会话核对整体目标和跨任务问题，即使只有一个任务也会执行这一关。整体审核未通过时，将问题交回 Lead，不自动扩大返工范围。

返回：

- `status: "approved"`：每项审核及最终整体验收给出符合证据规则的通过结论（`reviewRequired: false`）。
- `status: "needs_lead"`：工作或审核未通过、证据不足、存在阻塞或整体验收失败（`reviewRequired: true`）；停止剩余任务并将问题交回主模型。
- 每项结果的 `attempts` 按顺序记录每轮 `attempt`、执行会话 `sessionId`、独立审核会话 `reviewSessionId`、结构化报告与审核结论、状态及失败原因；任务顶层字段保留最后一轮结果。总体记录 `maxRevisions` 和 `integration`。审核未通过的候选报告不会交给后续任务。

### 取消、异常和隐私边界

- 取消时停止安排新任务/返工/审核；即使模型结果尚未返回，也会走已获得的原生 activation 句柄释放流程并等待释放完成，不返回虚假的通过状态。实际停止及资源回收依赖宿主原生接口，若宿主释放卡住，插件不能保证即时终止。失败或取消不会自动回滚文件；Lead 必须检查部分产物。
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
