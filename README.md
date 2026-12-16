# dsh-multimodel-supervisor
DeepSeek Harness multi-model collaboration, independent review and supervised execution.

## 多模型监工

目标：主模型拆解任务，小模型执行，强模型独立审查；审核拒绝后自动返工，并支持受控并行、智能模型选择、成本记录和可视化管理。

**当前阶段 F03：原生子智能体执行与交接。** F01/F02 的入口工具和预览继续可用；新增 `multimodel_execute`，通过 DSH 原生 spawn 子智能体按已配置的模型路由依次工作并返回报告。独立审查尚未实现，不能把执行完毕当成验收通过。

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

1. 在 DSH 中启用原生 Subagent（spawn）并配置允许子模型选择的名单，加入所有计划使用的 Worker 路由。DSH 0.2.2-rc.5 把名单保存到新会话，因此调整后需开启新会话。
2. 主会话选择配置中的 Lead 模型。使用 `multimodel_status` / `multimodel_plan` 确认角色和范围。
3. 明确要求执行后，让主模型使用相同的 goal、acceptance、tasks 调用 `multimodel_execute`。
4. 插件先核实根会话身份、主模型路由、会话授权中的所有 Worker、spawn 能力和可用模型配置，然后顺序启动原生子智能体。每个子智能体通过结构化输出提交实际产物、验证和未解决问题；后续任务收到前序报告。

返回：

- `status: "executed"`：子任务执行完毕并上报；**仍然需要独立审核**（`reviewRequired: true`）。
- `status: "needs_lead"`：有未完成、阻塞或无有效报告的任务，后续任务不再启动；主模型检查部分工作并处理。

注意：执行工具只在 `subagents`、`sessionProjections` 及 `llm` 服务可用时注册，所有调用沿用 DSH 原生权限/沙箱。任务范围和不再委派的要求通过提示传达，不能当作独立的写权限沙箱。F03 未实现强制审查或自动返工；这些是 F04 后续功能。当前测试使用真实 SDK 以及可控的模型执行测试替身，真实模型 API 端到端验证仍待最终演示。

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
