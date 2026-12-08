# dsh-multimodel-supervisor
DeepSeek Harness multi-model collaboration, independent review and supervised execution.

## 多模型监工

目标：主模型拆解任务，小模型执行，强模型独立审查；审核拒绝后自动返工，并支持受控并行、智能模型选择、成本记录和可视化管理。

**当前阶段 F02：模型角色配置与任务计划预览。** F01 的无副作用入口工具 `multimodel_ping` 继续可用；F02 增加 `multimodel_status` 和 `multimodel_plan`。这两个工具验证配置及任务计划，不会调用模型或执行工作。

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

真实客户端安装、模型调用与完整演示会按验收步骤单独验证。当前工具不需要 API Key、不会触发子任务，也不会读写用户工作区。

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

成功时返回 `status: "preview"` 和按顺序分配的实际角色路由；缺少必须字段、未知别名、超限或冲突的模型配置将报错。模型实际执行、独立审核、自动选模属于后续步骤。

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
