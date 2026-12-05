# 破门时刻 · 异常管理部

一款离线运行的像素风战术 Roguelike。你是跨空间联合政府异常管理部 BR-04 收容响应小队的指挥官：招募队员、分配异常装备、选入口、定方针，进入设施后随时暂停下达姿态、集火、投掷与撤离指令；走位与射击由小队自行判断。

- 平台：Android WebView，强制横屏。游戏可离线运行，内容更新由玩家手动触发
- 画面：16-bit 战术终端 + SVG 实时战术态势；多层设施（2~4 层）、暗区、掩体与布防逐局生成
- 单局：**一次行动 = 一场实时战斗**。事前配装选入口，事中可暂停指挥，事后只出报告
- 角色：四职业、随机姓名/属性/特质/专属技能、永久阵亡、经验升级、共享军械库
- 难度：标准 / 高压 / 收容失效；三档只改敌情与代价，不改技能充能
- 当前版本：**v3.17.0**（versionCode 55，战斗 AI 试玩版）

本版更新实时战斗 AI。队员能在掩体停步开火、绕开被队友挡住的射界，并为推进和救援互相掩护。敌人依据亲眼所见或听到的声音搜索，失去线索后返回布防点。标准档的多层任务延长了敌人的首轮反应时间和开火间隔。

对照 v3.16.0 的 72 组无狙击种子中，胜局 59 → 58，倒地 60 → 53，阵亡 0 → 7，超时 1 → 0。可运行 `node tools/audit/balance-paired.cjs --baseline b931d44 --n 24` 复查。

## 快速开始

```bash
npm test                 # 回归测试
npm run check            # 语法与约束检查
npm run build            # 源码 → assets/js/app.min.js（改完源码必须跑）
npm run serve            # 本地静态服务，浏览器预览
```

> `index.html` 加载的是 `app.min.js`。只改 `app/src/js/*.js` 而不 `npm run build`，浏览器里看到的还是旧逻辑。

### 构建 APK

需要 JDK 17 与 Android SDK：

```bash
JAVA_HOME=/path/to/jdk-17 gradle assembleRelease --console=plain
```

产物：`app/build/outputs/apk/release/app-release.apk`。

## 目录

```text
app/src/main/assets/
├── index.html / style.css / pixel.css
└── js/
    ├── missions.js    # 任务、小队模板、装备、编队、时机
    ├── characters.js  # 职业、姓名池、特质、专属技能、品质、经验成长
    ├── engine.js      # 战术推演、事件、专属技能、实时会话
    ├── run.js         # 行动创建、难度、角色池、招募、异常装备、结算
    ├── generator.js   # 多层设施生成（墙体、掩体、暗区、敌位）
    ├── tacview.js     # SVG 态势、镜头、迷雾、特效、气泡层
    ├── tour.js        # 新手引导遮罩与挖洞（与业务解耦）
    ├── quips.js       # 战术播报台词表（11 键 / 22 句）
    ├── audio.js       # 离线背景音乐与音效
    ├── log.js         # 事件文案层（v3.5.3 起不进包，仅供测试核对）
    └── app.js         # 界面、状态、存档、大厅与演出调度
test/                  # Node 回归测试
tools/                 # 构建、检查、审计、性能基准
```

## 文档

- [HANDOFF.md](HANDOFF.md)：交接状态、已知问题、下一阶段待办。
- [DEVELOPMENT.md](DEVELOPMENT.md)：架构、模块 API、数据模型、扩展指南。
- [CREDITS.md](CREDITS.md)：字体与素材授权。

## 当前状态

主链路为「首页 → 行动大厅 → 战前整备 → 实时战斗 → 战后报告」。v3.16.0 加入精英破门手白骑士、被动技能「舍己」、离线背景音乐与音效，并改进横屏布局和旧伤结算。v3.0 起废弃 6 节点路线页，`buildMap` / `missionForNode` 仅保留给旧测试；`DEVELOPMENT.md` 中关于路线页的描述属于历史结构，以源码与 `HANDOFF.md` 为准。

已知未做（详见 `HANDOFF.md` 第 3.9 节）：主题在战术屏没有视觉差异、每层敌人偏少、台词池浅、缺长期目标。

## 约束

- Android 网络权限用于手动检查与下载签名内容更新。游戏使用内置或已验证的本地内容。
- [内容更新的发布格式与接入说明](<diagnostics/step12/README.md>)。
- 全部人物、地点与事件均为虚构。
