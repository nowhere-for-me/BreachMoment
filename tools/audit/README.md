# 审计脚本

这里只保留**当前版本仍然可用**的脚本。按版本一次性写的截图脚本已移入 `archive/`，它们依赖当时的界面结构，改版后多数跑不通，仅作历史参考。

| 脚本 | 用途 | 依赖 |
| --- | --- | --- |
| `probe-invariants.cjs` | 不变量探针：跑真实对局，每 5 步核对血量上限、坐标、投掷半径、id 唯一性 | 无浏览器，Node 直接跑 |
| `probe-variety.cjs` | 内容重复度探针：布局唯一率、楼层/敌人数分布、每局台词条数与单句频次 | 无浏览器，Node 直接跑 |
| `probe-roles.cjs` | 兵种距离分布：统计各档实际交战距离，用于校准 `ROLE_PROFILE` | 无浏览器 |
| `coordination-regression.cjs` | 步骤五历史对照，固定 `b2d98c3` 和 `b30707d` | Node、本地 Git 历史 |
| `enemy-regression.cjs` | 步骤六对照，以 `b30707d` 为基线，复跑七个冻结输入及一个均衡姿态对照 | Node、本地 Git 历史 |
| `balance-paired.cjs` | 用平衡脚本的相同配置逐种子比较 `b30707d` 与当前引擎，记录各难度胜率、超时率及终局楼层 | Node、本地 Git 历史 |
| `v380-shots.mjs` | v3.8 台词气泡截图（横屏 / 小屏） | 本地静态服务 + Chromium |
| `layout-verify.mjs` | 横屏三档布局验收，输出超标项 | 同上 |
| `exec-controls.mjs` | 战术屏控件全流程点击审计，捕获 JS 错误 | 同上 |
| `tour-check.mjs` | 新手引导八步高亮与穿透检查 | 同上 |
| `ui-probe.mjs` | 主链路 UI 巡检（首页 → 大厅 → 简报 → 战术 → 报告） | 同上 |
| `interaction-smoke.mjs` | 关键交互冒烟：招募、编成、整备、拆解 | 同上 |

浏览器类脚本统一从 `tools/lib/target.mjs` 取地址与启动参数，默认指向本地静态服务：

```bash
npm run serve          # 起服务
node tools/audit/layout-verify.mjs
```

## 固定战例回放

```bash
npm run audit:coordination
node tools/audit/enemy-regression.cjs
node tools/audit/balance-paired.cjs --n=30 --out=dist/step6/balance-paired.json
```

固定战例脚本都接受可选的 JSON 输出路径。步骤六对照记录实时战果、敌人移动与开火、跨层和等待窗口，并比较完整回合制结果。报告附有输入、引擎和回放指纹。逐种子平衡对照默认每档 30 局，支持与平衡脚本相同的 `--posture`、`--diffs` 和 `--sniper` 参数。

## 口径提醒

- `probe-variety.cjs` 读的是**生成器产物**（`mission.enemies` 扁平表、`floor.layout.walls/covers`），不是 `missionForNode` 之后的战斗态。字段名与 v3.8.2 一致。
- 探针的结论只对当前种子集有效。改生成参数后要重跑，不能拿旧数字对比新版本。
