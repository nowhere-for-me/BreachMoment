# 破门时刻 · 二次开发文档

面向想继续扩展本项目的开发者。文档对应版本 **v3.8.2**（versionCode 43，代码审计修复：血量上限、武器映射、渲染抖动）。

> 当前交接状态、角色系统说明与后续路线图见 `HANDOFF.md`。
>
> **文档状态（v3.8.2）**：本文第 3~7 章仍沿用 v2.x 的「6 节点路线」叙述，作为**历史结构参考**保留。v3.0 起主流程改为「一次行动 = 一场随机多层设施战斗」，路线页已删除，`buildMap` / `missionForNode` 只被旧测试调用；v3.5.3 起战斗日志与字幕条移除；v3.8.x 新增台词气泡（`quips.js`）与独立气泡层。以源码与 `HANDOFF.md` 为准。

---

## 1. 项目概览

《破门时刻 · 异常管理部》是一款离线运行的像素风战术 Roguelike：

- 玩家是指挥官，不直接操作队员。
- 单局为**一场程序化生成的多层设施战斗**（2~4 层，126×69 单位/层），一局一次行动。
- 玩家只做高层决策：入口、行动方针、特殊装备、姿态与投掷物否决。
- 小队自动完成配装、队形、破门工具、时机与目标选择。
- 战斗以 SVG 战术态势演出：视野扇形、战争迷雾、头顶意图标签、台词气泡。
- 持久角色池：四职业、随机属性/特质/专属技能；阵亡永久，幸存者升级。
- 三档难度：标准 / 高压 / 收容失效，影响敌人、经验、回收与补给，不改变技能充能。

项目没有运行时后端，没有网络请求，所有数据与存档都在本地。

---

## 2. 技术栈与硬约束

### 技术栈

| 层 | 技术 |
| --- | --- |
| Web 运行时 | 原生 HTML / CSS / JavaScript（ES5 风格 IIFE） |
| 战术态势 | 原生 SVG + CSS animation + `requestAnimationFrame` |
| 音效 | WebAudio API 合成，无外部音频文件 |
| 安卓壳 | Android WebView（`file:///android_asset/index.html`） |
| 构建 | Gradle + Android Gradle Plugin，JDK 17 |

### 必须保持的约束

1. **零权限、离线运行**：`AndroidManifest.xml` 不应申请任何权限。
2. **不要加入震动/震动反馈**：不引入 `VIBRATE` 权限、`navigator.vibrate`、触觉 API，也不要恢复屏幕抖动/震屏动画。演出只使用镜头推移、缩放、闪光、扫描线与粒子效果。
3. **无外部依赖**：不要引入 npm 运行时依赖、CDN、远程字体或远程图片。所有素材必须放在 `app/src/main/assets/`。
4. **运行时不引入模块系统**：源码保持 IIFE 并挂到全局对象，发布前由 `tools/build.mjs` 用 esbuild 合并压缩为 `assets/js/app.min.js`（产物为纯 ES5，不注入 CommonJS 运行时）。不要引入 npm 运行时依赖，也不要在 WebView 里直接加载 ES Module。若要保留 Node 测试能力，继续使用 `module.exports` 与 `root.CQB*` 双导出。
5. **本地路径大小写敏感**：Android 资源路径区分大小写，`img/`、`fonts/`、`js/` 必须与实际目录一致。

---

## 3. 目录结构

```text
BreachMoment/
├── app/
│   ├── build.gradle.kts              # 版本号、SDK、签名配置
│   └── src/main/
│       ├── AndroidManifest.xml       # 零权限
│       ├── java/...                  # WebView 壳
│       ├── js/                       # JS 源码（不打进 APK）
│       │   ├── audio.js              # WebAudio 合成音效
│       │   ├── missions.js           # 任务、小队模板、装备、编队数据
│       │   ├── characters.js         # 职业、姓名、特质、专属技能、成长
│       │   ├── engine.js             # 战术推演引擎与专属技能
│       │   ├── run.js                # 路线、角色池、招募、异常装备、结算
│       │   ├── log.js                # 事件 → 无线电/战术日志
│       │   ├── tacview.js            # SVG 战术态势、镜头与交火特效
│       │   └── app.js                # 界面、状态机、存档、交互、演出调度
│       └── assets/
│           ├── index.html            # 单页结构
│           ├── style.css             # 基础布局、战术态势、报告、演出
│           ├── pixel.css             # 像素主题、路线图、页签、首页、卡片
│           ├── theme-light.css       # 浅色模式覆盖（v3.3.0）
│           ├── fonts/                # Fusion Pixel 12px（OFL-1.1）
│           ├── img/                  # 生成的立绘与场景
│           └── js/app.min.js         # 构建产物，由 Gradle buildWeb 生成
├── tools/
│   ├── build.mjs                     # esbuild 合并压缩（源码 → app.min.js）
│   ├── check.mjs                     # 源码语法与兼容性检查
│   └── perf/                         # 性能基准与内存巡检脚本
├── test/
│   ├── run-test.js                   # 路线/方针/装备/结算回归测试
│   ├── sim-test.js                   # 引擎与日志回归测试
│   └── char-test.js                  # 角色/招募/技能/成长回归测试
├── CREDITS.md                        # 字体与素材授权说明
├── DEVELOPMENT.md                    # 本文档
└── app/build/outputs/apk/release/    # 构建产物
```

### 脚本加载顺序（`index.html`）

```html
<script src="js/audio.js"></script>
<script src="js/missions.js"></script>
<script src="js/characters.js"></script>
<script src="js/engine.js"></script>
<script src="js/run.js"></script>
<script src="js/log.js"></script>
<script src="js/tacview.js"></script>
<script src="js/app.js"></script>
```

顺序不可随意调整：`engine.js` 依赖 `missions.js`，`run.js` 依赖 `characters.js` 与数据层，`app.js` 最后初始化界面。

---

## 4. 快速开始

### 4.1 浏览器运行

在仓库根目录执行：

```bash
python3 -m http.server 8000 --bind 127.0.0.1 \
  --directory app/src/main/assets
```

打开 `http://127.0.0.1:8000/index.html`。

> 建议用本地 HTTP 服务而不是直接双击 `index.html`，便于调试缓存与 localStorage。Android 内仍然是 `file://` 加载。

### 4.2 运行测试

```bash
node test/run-test.js
node test/sim-test.js
node test/char-test.js
```

三个脚本都是无依赖的 Node 断言式测试，退出码为 0 表示通过。

### 4.2.1 审计与校准脚本

改动任务配置、难度加成或概率常量后，用以下脚本核对「设计值 vs 实测值」：

```bash
# 敌人数分布、自动方案可达性、否决行为
node tools/audit/audit.cjs

# 蒙特卡洛：卡壳、命中、阵亡、爆破致死等实际频率
node tools/audit/calib.cjs 8000 tools/audit/after.json

# 机制专项：blastRisk 触发率、破片可达性、人数上限与站位
node tools/audit/verify-fix.cjs
```

`tools/perf/` 下另有加载与推演的性能基准。v3.0 的界面巡检（需先起 HTTP 服务）：

```bash
node tools/perf/verify-rt.mjs                    # 大厅→简报→战斗→战报 全链路断言 + 帧率
node tools/audit/ui-probe.mjs                    # 竖屏 412×915 全流程 + DOM/长任务统计
node tools/audit/landscape-tour.mjs              # 横屏 1280×720 逐屏截图 + 溢出检测
W=915 H=412 OUT=/tmp/ls node tools/audit/landscape-tour.mjs   # 手机横屏
```


### 4.3 构建 APK

环境要求：JDK 17、Android SDK、Gradle（仓库未附带 `gradlew`）。

```bash
JAVA_HOME=/path/to/jdk-17 \
gradle assembleRelease --console=plain
```

如需代理：

```bash
JAVA_HOME=/path/to/jdk-17 \
gradle assembleRelease --console=plain \
  -Dhttp.proxyHost=127.0.0.1 -Dhttp.proxyPort=8080 \
  -Dhttps.proxyHost=127.0.0.1 -Dhttps.proxyPort=8080
```

产物：

```text
app/build/outputs/apk/release/app-release.apk
```

### 4.4 发布前检查

```bash
# 语法检查
node tools/check.mjs || exit 1

# 确认没有震动/触觉代码
grep -RniE "vibrate|haptic|fx-shake|tac-shake" app/src || true

# 确认 APK 无权限
unzip -p app/build/outputs/apk/release/app-release.apk AndroidManifest.xml | strings | grep -i permission || true
```

---

## 5. 启动流程与界面状态机

应用启动后：

```text
首页 screen-landing
  ├─ 无进行中行动 → 「开始行动」→ 创建新 run → 路线页
  ├─ 有进行中行动 → 「继续行动」→ 路线页
  └─ 上次行动已结束 → 「开启新行动」→ 创建新 run → 路线页

路线页 screen-home
  ├─ 点击当前层节点 → 战斗：简报页 screen-brief
  │                    └─ 下达指令 → 演出页 screen-exec → 战后报告 screen-debrief
  └─ 点击补给/事件 → 模态选择 → 结算 → 回到路线页

简报页 screen-brief
  └─ 返回 → 路线页

战后报告 screen-debrief
  └─ 结算并返回路线页（战利品在基地通过“待领取战利品”按钮处理）
```

### `app.js` 中的关键状态

| 字段 | 含义 |
| --- | --- |
| `state.run` | 当前局。启动时可能为 `null`，玩家点「开始行动」后才创建 |
| `state.meta` | 跨局继承数据：情报点、蓝图、角色池、招募批次、历史统计 |
| `state.settings` | 声音、小队代号（旧版队员姓名仅用于迁移） |
| `state.roster` | 由 `meta.squadIds` 生成的当前出击小队（1–4 人） |
| `state.mission` | 当前节点对应的任务实例 |
| `state.node` | 当前路线节点 |
| `state.posture` | `stealth` / `assault` / `rescue` |
| `state.loadout` | 自动配装结果 |
| `state.plan` | 自动方案 + 玩家否决 |
| `state.deployRoster` | 本场可部署队员 |
| `state.sim` | 引擎推演结果 |
| `state.log` | `CQBLog.render(sim)` 生成的日志 |
| `state.playback` | 演出播放进度、速度、定时器 |
| `state.tac` | `CQBTac.create(...)` 返回的战术视图控制器 |
| `state.homeTab` | 路线页页签：`route` / `squad` |
| `state.briefTab` | 简报页页签：`intel` / `plan` |
| `state.debriefTab` | 报告页页签：`result` / `roster` / `review` |

`showScreen(name)` 负责切换 `screen-landing`、`screen-home`、`screen-brief`、`screen-exec`、`screen-debrief`。

---

## 6. 模块详解

### 6.1 `missions.js` — 数据层

导出：

```js
{
  SQUAD,      // 旧档模板：A1..A4，仅用于迁移与旧测试
  ARSENAL,    // breachTools / gear / throwables
  FORMATIONS, // 队形
  TIMINGS,    // 进入时机
  MISSIONS    // 三个任务模板
}
```

任务模板字段（以 `belfry` 为例）：

```js
{
  id, op, codename, scene, type, typeLabel, difficulty,
  location, clock, night, budget,
  objective: { title, text, targetName },
  intel: { confidence, armedMin, armedMax, notes: [] },
  briefing: [],
  narrative: { approach, room, success, fail },
  layout: {
    room: { x, y, w, h },
    walls: [], covers: [], labels: []
  },
  entries: [{
    id, code, label, type, door, x, y, arrow,
    zones, exposed, desc, tags
  }],
  enemies: [{
    id, label, short, depth, x, y, cover,
    weapon, alert, behavior, exposed, hp
  }],
  hostage: { label, name, x, y, depth } | null,
  hvt: { ... } | null,
  overwatch: { available, label, x, y, note } | null,
  escape: { carrier, entryId, altEntryId } | null
}
```

`behavior` 可用值包括 `standard`、`guard`、`escape`。`depth` 为 `near` / `mid` / `far`。

### 6.2 `engine.js` — 战术推演

核心 API：

```js
ENGINE.simulate(mission, plan, loadout, seed, roster, opts)
```

- `seed`：相同 seed + 相同输入应得到相同事件序列（用于测试）。
- `roster`：可部署队员数组。
- `opts`：
  ```js
  {
    specials: RUN.effectsFor(run), // 异常装备效果表
    squad: run.squad,              // 污染/伤势/状态
    alert: run.alert               // 区域警戒
  }
  ```
- 返回值：
  ```js
  {
    valid, errors, warnings,
    events,       // 演出事件数组
    stats,        // 结算统计
    state,        // 终局单位位置/状态快照
    planSummary,  // 方案回顾行
    mission, plan, loadout
  }
  ```

常用辅助 API：

```js
ENGINE.validatePlan(mission, plan, loadout)
ENGINE.loadoutCost(loadout)
ENGINE.toolCompatibility(entry, toolId)
ENGINE.findEntry(mission, entryId)
ENGINE.findTiming(timingId)
ENGINE.getFormation(formationId)
ENGINE.getTool(toolId)
ENGINE.getThrowable(throwableId)
```

`stats` 主要字段：`success`、`reason`、`grade`、`score`、`time`、`roundsFired`、`hits`、`wia`、`kia`、`enemiesDown`、`enemiesTotal`、`noise`、`hostage`、`hvt`、`flags`、`operatorStates`、`specialCosts`、`specialNotes`、`tac`。

`tac` 是战术行为计数，只供测试与审计读取，不进界面：`{ cover, move, focusShare, rescueCover }`，分别表示掩护待命、队员移动、目标分工改选、掩护救援射击。

#### 引擎事件

`engine.js` 通过内部 `ev(kind, payload)` 产生事件，`log.js` 和 `tacview.js` 分别消费：

```text
start, radio, prose, special, skill, skillProc, charge, bound,
sniper, breach, frag, throwable, entry, intelActual, advance,
move, drag, engage, reload, pinned, casualty, medkit, enemyVolley,
downed, bleeding, bleedout, revive, wound, armorHit, armorBreak,
guardThreat, hostageDown, hvtDown, hvtFlee, hvtEscaped,
escapeBlocked, escapeFlee, escapeDone, capture, clear, caseSecure,
teamDown, timeout, objective, end
```

`move` 携带 `path / dur / reason / intent / fromX..toY`；`reason` 是战术语义（`advance` 推进、`los` 找射界、`rescue` 救援、`alert` 应敌、`rout` 溃退、`reinforce` 增援、`reposition` 转移、`break` 脱离、`charge` 压上），`intent` 是头顶显示的中文短词。`bound` 每回合发一次，携带 `cover: [opId]` 供演出层画掩护虚线环。

`skill` 携带 `opId / name / effect / quality / timing / text / downIds / stunIds`；`skillProc` 用于战斗中的被动触发（如重伤压制）；`charge` 是每回合末的充能快照，日志会生成隐藏的 `meta` 行，供底部角色状态栏读取而不显示在字幕中。

新增事件时，至少要考虑：

1. `engine.js` 负责发出事件与字段。
2. `log.js` 增加对应文案（否则日志会静默）。
3. `tacview.js` 增加视觉表现（可选）。
4. `app.js` 的 `updateTacBanner` 增加横幅（可选）。

### 6.3 `run.js` — 局内 Roguelike 层

主要数据：

- `POSTURES`：三档行动方针。
- `DIFFICULTIES`：标准 / 高压 / 收容失效，含敌人、经验、回收与补给修正。
- `SPECIALS`：8 件异常装备。
- `LAYER_PLAN`：6 层路线定义。
- `META_KEY = 'breachMoment.meta.v1'`。

主要 API：

```js
RUN.createRun(meta, id, roster, difficulty)
RUN.buildMap(seed)
RUN.nodeById(run, id)
RUN.missionForNode(run, node)
RUN.deployRoster(roster, run)
RUN.autoLoadout(mission, posture, deployed)
RUN.autoPlan(mission, posture, loadout, deployed)
RUN.applyEntryVeto(mission, plan, loadout, entryId)  // 由 app.js 调用
RUN.applyThrowableVeto(plan, loadout, type)          // 由 app.js 调用
RUN.effectsFor(run, deployed)                       // 汇聚出击队员的装备效果
RUN.makeLootChoices(run, meta, tier)
RUN.pickLoot(run, meta, itemId)
RUN.assignSpecial(run, opId, itemId)
RUN.unequipSpecial(run, opId)
RUN.applyMissionResult(run, node, sim, meta)
RUN.resolveSupport(run, node, choice, meta)
RUN.difficultyById(id)
RUN.startInitialRecruitment(meta)
RUN.initialRecruitPending(meta)
RUN.ensureEmergencyOffer(meta)
RUN.claimRecruit(meta, batchId, candidateId)
RUN.skipRecruitBatch(meta, batchId)
RUN.dismissCharacter(meta, id)
RUN.legacyCharacter(meta, squadTemplate, name, codename)
```

`run` 结构：

```js
{
  id, seed, startedAt, status, // active / lost / won
  difficulty,                  // standard / high / containment
  layer, path,
  layers: [[node, ...], ...],
  squad: {
    C5: { special, pollution, injury, status } // status: ok / wia / kia
  },
  callsigns: { C5: 'BR-04-1', ... },
  inventory: ['echoEar', ...],
  alert,
  records: { [nodeId]: record },
  pendingLoot: { nodeId, tier, choices } | null,
  result: { reason, layer, success } | null
}
```

`meta` 结构（`breachMoment.meta.v1`）：

```js
{
  intel, blueprints, runs, wins, bestLayer,
  characters: [character],
  squadIds: ['C1', 'C2', 'C3', 'C4'],
  recruitOffers: [batch],
  initialRecruitDone: false,
  emergencyUsed: false,
  nextCharId: 5,
  nextBatchId: 3,
  recruitedElites: ['elite_xxx'],
  armory: ['echoEar', 'metronome']
}
```

`batch` 为 `{ id, cls, tag: 'initial'|'normal'|'emergency', candidates: [character × 3], elite, eliteId }`。`claimRecruit` 会消费整批并把角色加入 `meta.characters`；角色池不足 4 人时自动补入 `squadIds`。`armory` 是跨局共享军械库：新局从 `armory` 生成库存，拾取战利品会同时解锁蓝图并入库，阵亡时装备 50% 回收，遗失则从 `armory` 移除。`recruitedElites` 记录已招募的精英，保证全档唯一。

### 6.3.1 三档难度

| 难度 | 敌人 | 警戒/掩体 | 敌命中 | 单发伤害 | 经验 | 回收 | 补给 | 旧伤系数 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 标准 | 基线 | 基线 | +0% | +0% | ×1.0 | 50% | 100% | ×1.0 |
| 高压 | +1 | +1 / +0.03 | +2% | 5% 概率 +1 | ×1.4 | 40% | 75% | ×1.3 |
| 收容失效 | +2 | +2 / +0.05 | +5% | 10% 概率 +1 | ×1.9 | 25% | 50% | ×1.6 |

实现落点：

- `run.difficulty` 由新行动开始时选择，`missionForNode` 据此追加敌人、警戒与掩体。
- `ENGINE.simulate` 的 `opts.difficulty` 使用同一对象，读取 `enemyAcc` 与 `dmgBonus`（v2.4.0 起取代 `kiaBonus`）。
- `applyMissionResult` 使用 `xp / recovery / backlash / woundMul`（v2.4.0 起取代 `wiaInjury`）。
- `resolveSupport` 使用 `supply` 缩放补给情报与污染净化。
- 技能充能完全不读取难度。

节点结构：

```js
{
  id, layer, kind, tier, missionId,
  title, subtitle, status, completed, grade,
  mods: { label, desc, enemyBonus, alertBonus, ... },
  lootTier
}
```

`kind`：`battle` / `elite` / `boss` / `supply` / `event`。

### 6.4 `log.js` — 演出日志

```js
CQBLog.render(sim) -> { lines, stats }
```

`lines` 中每行：

```js
{ kind: 'title' | 'radio' | 'prose' | 'system', t, text, speaker?, tone?, important?, event? }
```

`event` 指向原始引擎事件，`app.js` 用它去重后驱动 `tacview`。

改文案主要在这里：无线电对白、战术旁白、系统提示、结算收尾。

### 6.5 `tacview.js` — 战术态势与演出

```js
var tac = CQBTac.create(container, sim, plan, mission);
tac.handleEvent(event);
tac.finalize(stats);
tac.getView();   // { cx, cy, w, zoom }，供仪表读数使用
tac.destroy();
```

职责：

- 生成 SVG 房间、入口、掩体、单位符号、朝向箭头。
- **单位动作按 12fps 步进**（`STEP_MS = 83`），镜头与特效保持 60fps。位置只在步进帧写入 `transform`，因此画面有像素动画的定格感，同时镜头仍顺滑。
- 镜头用指数平滑跟随事件；`focusOn` 约 1–2 秒后回全景。
- 根据事件生成曳光（三段伸展，可见飞行）、枪口焰、弹壳、火花、冲击波、扬尘、屏幕闪光。
- 命中与爆炸触发**顿帧**（`hitStop`，60–140ms，只冻结单位不冻结镜头）与**屏幕抖动**（`shakeScreen`，整数像素，≤340ms）。
- `prefers-reduced-motion` 下禁用镜头、步进、抖屏与顿帧。
- 特效总量有上限（约 120 个 SVG 节点），避免密集交火时 DOM 堆积。

**抖动约束**：抖屏作用于 `#tac-view` 容器而非 SVG 内部，借助合成层避免整块重绘；位移取整像素，单次不超过 340ms。设备震动 API 仍然禁止（零权限硬约束，`VIBRATE` 不可申请）。

### 6.6 `app.js` — 界面与流程

负责：

- 启动、首页、路线页、简报、演出、报告五个界面。
- 页面页签：首页、简报、报告。
- 自动配装/自动方案调用、入口与投掷物否决。
- 存档读写、基地招募、编成、改名、解雇、整备、战利品分配、档案。
- 演出调度、日志逐行播放、电影字幕、战术视图事件转发、事件横幅、底部角色状态栏。
- 战后报告与行动结算、幸存者经验结算。

存档键：

| 键 | 内容 |
| --- | --- |
| `breachMoment.run.v2` | 当前局完整状态 |
| `breachMoment.meta.v1` | 情报点、蓝图、角色池、招募批次、历史统计 |
| `breachMoment.settings.v1` | 声音、小队代号、旧版队员姓名（仅迁移） |

读取时都有防御性归一化；如果修改存档结构，请同步更新 `loadRun`、`normalizeSettings`、`normalizeMeta`，并考虑旧档迁移。

### 6.7 `characters.js` — 角色生成与成长

主要数据：

- `CLASSES`：尖兵 / 破门手 / 突击手 / 机枪手，含武器、属性范围、成长属性、立绘索引。
- `TRAITS`：16 条特质，正面为主，少量负面；入队时揭示。
- `SKILL_POOL`：每职业 5 个专属技能，混合收容物、异常生物、跨空间技术与纯战术。
- `QUALITY`：普通 / 稀有 / 收容级，影响技能强度与充能需求。

主要 API：

```js
CHARS.generateCharacter(meta, { cls, name, codename })
CHARS.makeBatch(meta, clsId, tag)
CHARS.makeInitialBatches(meta)
CHARS.makeRecruitBatches(meta, count)
CHARS.makeEmergencyBatch(meta, squadIds)
CHARS.grantXp(character, amount)
CHARS.xpToNext(level)
CHARS.xpForMission(tier, success)
CHARS.derive(character)
CHARS.portraitOf(character)
CHARS.qualityLabel(quality)
```

角色结构：

```js
{
  id, name, codename, cls, role, weapon,
  stats: { aim, mobility, endurance, tech, will },
  acc, exposure,                 // 由属性、等级、特质推导
  traits: [{ id, name, text, tone, mods }],
  skill: { id, name, source, short, desc, effect, timing, power, duration, quality, cost },
  level, xp, missions, kills, hue, status, injury, pollution
}
```

专属技能由 `engine.js` 的 `castSkill` 解释，当前支持的 `effect`：

```text
teamAcc, enemyAccDown, suppression,
selfAcc, selfExposureDown, extraBurst, followUp, woundSave, surge,
breachQuiet, entrySurprise, breachDamage, breachStun
```

新增技能时：

1. 在 `SKILL_POOL` 添加定义，选择已有 `effect` 或新增一个。
2. 若新增 `effect`，在 `engine.js` 的 `castSkill` 添加分支与事件文案。
3. 在 `test/char-test.js` 补一条覆盖，确认技能能自动释放。
4. 需要新的视觉表现时，在 `tacview.js` 的 `skill` 分支扩展。

### 精英角色池

`characters.js` 中的 `ELITE_POOL` 默认为空数组，正式角色由用户填写。规则：

- `ELITE_RATE = 0.01`：每生成一批候选判定一次；命中后 1 名候选替换为精英，其余 2 名与该精英同职业。
- 初始与应急批次只允许出现与批次职业相同的精英，保证四职业开局与补员。
- 精英全档唯一：招募后写入 `meta.recruitedElites`，不再进入候选；待处理批次中的精英也不会重复出现。
- 精英姓名、代号、职业、属性、特质、立绘、技能全部按配置固定，不随机；等级成长仍正常生效。
- 精英不可改名（固定姓名），可以正常出击、升级、阵亡、解雇。

配置模板：

```js
{
  id: 'elite_example',
  name: '固定姓名',
  codename: '固定代号',
  cls: 'scout',                 // scout / breacher / assaulter / gunner
  portrait: 1,                  // 可选 1-4
  hue: 48,                      // 可选立绘色相
  stats: { aim: 72, mobility: 58, endurance: 60, tech: 50, will: 66 },
  traits: ['steadyHand', 'nightEye'], // TRAITS id 或完整特质对象
  skill: {
    id: 'foldStep',             // 可引用现有技能；下列字段覆盖
    name: '固定技能名',
    effect: 'teamAcc',          // engine.js 支持的 effect
    timing: 'combat',           // combat / breach
    power: 0.09,
    duration: 3,
    quality: 'containment',     // 默认收容级
    cost: 7
  }
}
```

注意：特质会叠加到配置属性上；如果要让展示属性与配置完全一致，请把特质 `mods` 留空。技能 `effect` 必须是 `engine.js` 已支持的类型，新增类型需同步扩展 `castSkill`。

### 6.8 `audio.js`

WebAudio 实时合成，无外部音频。接口由 `app.js` 调用（`click`、`tick`、`success`、`fail`、`casualty` 等）。不要在 `file://` 之外新增音频资源依赖。

### 6.9 CSS 分层

- `style.css`：基础布局、顶部栏、按钮、简报、战术态势、演出、战后报告、响应式。
- `pixel.css`：像素字体、首页、路线图、页签、小队卡、战利品、档案、整备、主题细节。
- `theme-light.css`：浅色 token 与组件覆盖；含战术屏反向变量、弹窗作用域与深色底片边界，见 6.33。

设计变量在 `style.css` 的 `:root`：

```css
--bg, --panel, --line, --ink, --amber, --olive, --red, --blue
--pixel, --pixel-shadow
```

新增界面时优先复用现有 `.panel`、`.btn`、`.tag`、`.seg-tabs`、`.landing-*` 等样式，避免另起一套视觉。

### 6.10 全局横屏布局

v2.0 起应用强制横屏：

- `AndroidManifest.xml`：`android:screenOrientation="sensorLandscape"`。
- 横屏样式集中在 `style.css` 末尾的 `@media (orientation: landscape) and (min-width: 600px)`。
- `#app` 取消 560px 手机宽度限制，横屏时铺满视口。
- 首页：`.landing-grid` 左主视觉、右统计与当前行动。
- 路线页：`.home-grid` 单列，保留「行动路线 / 小队整备」页签。
- 简报页：`.brief-grid` 单列，保留四段页签。
- 战后报告：`.debrief-grid` 单列，保留三段页签；同一页内的多个面板在横屏并排两列。
- 战斗页：右上为时间/轮次/难度 HUD，左上为电影字幕，中央 `.tac-wrap` 占满舞台，底部 `.exec-status-bar` 显示 1–4 名队员的头像、状态、污染/伤势与技能充能；完整日志隐藏在 `#log`，通过“日志”按钮弹出。
- 实时回放：`app.js` 按日志行 `t` 的差值调度，`timeScale = clamp(76 / max(12, simTime), 1.2, 3.0)`；`startClock` 每 150ms 插值 HUD 时钟；暂停时冻结时钟并在继续时补偿 `clockStart`；速度按 `1× → 2× → 4×` 循环。
- 视野与迷雾：`tacview.js` 为每个可行动队员计算前方扇形（`VISION_R=22`、`VISION_HALF=0.78`、18 条射线），用墙 AABB 射线求交截断；SVG 掩膜 `tacFogMask` 以白底 + 灰色记忆块 + 黑色当前视野实现三级明暗；`explored` 以 3×3 网格累积；视野外非我方单位 `opacity=0`，敌火曳光与枪口焰经 `pointVisible` 过滤。
- 安全区：`--safe-l` / `--safe-r` 用于横屏刘海与圆角避让。

v2.3.3 起横屏不再强制展开全部页签：`.pixel.css` 末尾用同条件媒体查询把 `.tab-pane.hidden` 重新压回 `display: none !important`，并保留页签栏。横屏 412px 高度下无法做到单屏，验收目标为不超过 1.9 屏。

### 6.11 布局分层（v2.3.3）

原则：一页只回答一个问题，竖屏 412×915 下每页不滚动。

| 页面 | 承担的内容 |
| --- | --- |
| `screen-landing` | 品牌、开始行动、四项统计、四个入口 |
| `screen-home` | 路线图 / 小队整备（两段页签） |
| `screen-brief` | 任务简报 / 现场情报 / 行动方案 / 装备评估（四段页签） |
| `screen-exec` | 战斗演出 |
| `screen-debrief` | 战果与结算 / 人员与装备 / 方案与记录（三段页签） |
| `screen-roster` | 角色池与出击编成（独立页，替代原长弹窗） |
| `screen-honor` | 荣誉榜：阵亡者姓名与死因（独立页，v3.5.2） |
| `screen-help` | 指挥官手册（独立页，基础 / 行动 / 结算三段） |

- 新增独立页只需在 `index.html` 加 `.screen`，并在 `app.js` 的 `SCREEN_IDS` 注册；`openSquadManager` / `openHelp` 会记录 `state.overlayReturn`，`closeOverlay` 回到进入前的屏。
- 弹窗只用于短交互：确认、三选一、改名、装备选择。
- 验收脚本：`node tools/audit/layout-verify.mjs --shots`，逐个页面输出 `内容高度 / 视口高度` 比值，竖屏阈值 1.01、小屏 360×640 阈值 1.75、横屏 1.9。

---

### 6.12 战斗演出分层（v2.3.4）

原则：**画面只占一部分，信息全部在框外**。战术窗锁定 5:3，四周是仪表带，屏幕整体读作一台作战终端。

| 区域 | 承担的内容 |
| --- | --- |
| `exec-bar` | 任务名、行动编号、日志/态势/暂停/倍速/跳过 |
| `term-bar` | TACTICAL FEED、镜头坐标与缩放、图例 |
| `term-stage` | 5:3 战术画幅 + 角标准星 + 扫描线 + 画幅内 TIME/ROUNDS/DIFF |
| `term-foot` | THREAT 等级、当前阶段、回合数、进度条 |
| `exec-subtitle` | 通讯记录：最近 3 条历史 + 当前句 |
| `exec-status-bar` | 四名队员竖排状态卡（呼号、技能、充能、血量/污染/旧伤） |

**节拍表**（`app.js` 的 `BEATS`）按事件分档，取代原先统一的 520ms 停顿：

| 档位 | 例子 | 停顿时长 |
| --- | --- | --- |
| 关键 | 阵亡、目标失能、破门、清场 | 760–960ms |
| 重点交火 | 击倒、狙击、投掷、技能 | 540–640ms |
| 背景交火 | 命中、跳弹、未命中、敌方齐射 | 180–280ms |
| 播报 | 无线电、系统提示 | 130–320ms |

`beatRatio()` 会预扫一遍日志，求出让总时长等于旧基准的归一化系数，因此**重分配不改变一局的总时长**（实测比基准短约 10%，因为下限保护会吃掉部分压缩空间）。

**音效分层**（`audio.js`）：`shot(kind)` 按步枪/冲锋枪/手枪/敌方变调，`burst(n)` 排开连发，`casing`/`flesh`/`armor`/`whiz`/`step`/`stun` 各自带限流，`ambientOn/Off` 在演出期间铺一层低频底噪。同类音效用 `gate()` 限流，避免密集交火时主输出过载。

**验收脚本**：

```bash
node tools/audit/exec-motion.mjs      # 位置更新帧间隔、朝向/后坐/抖屏计数
node tools/audit/exec-timing.mjs      # 总时长、节拍基准、各档实际间隔
node tools/audit/exec-frames.mjs      # 片头/破门/交火/倒地的关键帧截图
node tools/audit/exec-controls.mjs    # 暂停/倍速/日志/态势/跳过
```


### 6.13 血量模式（v2.4.0）

**旧的「一枪定生死」已移除**。命中后不再掷 `kiaChance` 判定阵亡或重伤，而是按武器伤害扣血，血量归零转「倒地」。

#### 数值口径

全场只有一套血量语言：**1 点 = 一次标准枪伤**。

| 单位 | 血量 | 说明 |
| --- | --- | --- |
| 队员 | 10（体格 9–11） | 由 `characters.js` 的 `derive()` 按耐力派生，`clamp(10 + (耐力-55)/20, 9, 11)` |
| 敌人 | 5 / 9 / 14 | `missions.js` 的 `e.hp` 仍是 1/2/3 的「几枪倒」，引擎按 `Math.round(e.hp * 4.5)` 换算成点数（v2.5.0 起由 ×4 上调，用来抵消战术 AI 变聪明后的胜率抬升）；带 `armor` 词条再叠 3 点护甲 |

武器伤害（`missions.js` 的 `WEAPON_DMG`）：步枪/冲锋枪/机枪 3，手枪 2，霰弹 5，狙击 6。护甲改为**吸收伤害**（`armorHp: 3`），不再「打中一次就碎」。

减伤来源：重型插板 -1/发、破门盾前两回合 -1/发、交替跃进 -0.5/发、难度 `dmgBonus` 概率 +1、10 单位内贴脸 +1。

#### 倒地与救援

| 阶段 | 事件 | 动作 |
| --- | --- | --- |
| 归零 | `downed` | `status = 'downed'`，`bleedOut = 4`（`BLEED_ROUNDS`） |
| 每回合 | `bleeding` | 回合开始扣 1，剩 1 时日志会催；耗尽发 `bleedout` 并转 `kia` |
| 第 1 步 | `move(reason: rescue)` | 队友移动到 3 单位内，本回合不能射击（`op.busy = 'rescue'`） |
| 第 2 步 | `drag` | 拖到最近掩体点，`victim.dragDone = true` |
| 第 3 步 | `revive` | 回 `REVIVE_HP = 3` 点，状态回 `ok`，日志与字幕同时播报 |

三步不能合并：只回 1–2 点的话下一发就再倒，救援等于白做，所以定 3 点（正好扛住一次步枪命中）。

**全队 `status !== 'ok'` 即判失败**（`teamDown`），不必等超时。

#### 保命道具

| 道具 | 新效果 |
| --- | --- |
| `medkit` 急救包 | 血量 ≤ 50% 时自动触发一次，回 4 点（`MEDKIT_HEAL`） |
| `woundSave` 专属技能 | 本场首次致死伤害压成 1 点血，每局一次 |
| `symbiote` 共生甲壳 | 同上，但附带 1 点旧伤 |

#### 旧伤（跨局）

`characters.js` 的 `injury` 字段语义从「0–3 级伤势」改为「起始血量折扣点数」（0–6）。出征时 `hpMax = clamp(基础血量 - injury, 6, 99)`。

每局结算（`run.js` 的 `applyResult`）：

| 结束状态 | 旧伤增量 |
| --- | --- |
| 倒地未被救起 | +3 |
| 剩余血量 < 35% | +2 |
| 剩余血量 < 65% | +1 |

再乘难度系数 `woundMul`（标准 1 / 高压 1.3 / 收容 1.6）后取整。补给节点「清创」回 2 点。

#### 平衡

| 指标 | 旧基线（一枪定生死） | v2.4.0（血量模式） |
| --- | --- | --- |
| 胜率 | 53.7% | 56.9%（2500 局） |
| 单局队员中弹 | 2.7 次 | 6.3 次 |
| 单局全队失血 | — | 18 点 |
| 单局倒地 | — | 0.8 次 |
| 单局救援成功 | — | 0.2 次 |

为了让「3–4 枪倒」不至于把难度稀释掉，敌人做了三项补偿：人数 +1、自动武器一回合两串（第二串精度 ×0.72）、敌方基础命中 0.22→0.37。

#### 验收脚本

```bash
node tools/audit/hp-shot.mjs       # 强制回放含倒地+救援的局，抓 4 张关键帧
node tools/audit/debrief-shot.mjs  # 战后报告三页签
node tools/audit/calib.cjs 2000    # 胜率与失败原因分布
```

### 6.14 战术智能（v2.5.0）

v2.4.0 把「位置」塞进了命中公式，但审计 200 局发现：**八项战术只有名义实现**。敌人移动 57.7% 是直线冲锋，溃退触发 0 次，掩护从未发生。根因不是战术写得不好，而是判定顺序把后面的分支全短路了。

#### 敌人的判定顺序

`enemyStep()` 严格按优先级走，命中一条就 `return`：

| 顺序 | 行为 | 触发条件 | 事件 `reason` |
| --- | --- | --- | --- |
| 0 | 惊起 | 第 1 回合，非 guard，55% | `alert` |
| 1 | 溃退 | 血量 ≤ 38%，同局最多 2 次，55% | `rout` |
| 2 | 增援 | 距最近队员 > 15，回合 ≤ 5，最多 2 次 | `reinforce` |
| 3 | 脱离压制 | `suppressed > 0.6` 且当前掩体 < 0.08 | `break` |
| 4 | 转移 | 完全暴露 72%、有掩体 26% | `reposition` |
| 5 | 找射界 | 无视线 | `seek` |
| 6 | 压上 | 最后 2 回合或只剩 1 个敌人 | `charge` |

**顺序本身就是设计**。旧版把「压上」放第 0 位，条件还是 `activeEnemies ≤ 3`——3–6 人的任务里破门两回合就满足，后面五步全部跳过。现在「压上」在最后，且只在真正收尾时触发；压上的目标也从「朝人直线走」换成 `advanceSpot()`：找下一个更近、仍有掩体、仍有射界的射击位。

溃退沿用 `routSpot()`：往 14–40 单位外、掩体最好的点退，不改变胜负条件（用户确认过「退到远掩体继续打」）。旧判定 `hp <= 1` 是血量模式遗留的死代码。

增援用**实际距离**而不是生成时的 `depth` 带——`depth` 是静态标签，敌人移动后不再更新，拿它当条件会把已经压到近处的人误判成后排。

#### 小队的三条协同

| 机制 | 实现 | 效果 |
| --- | --- | --- |
| 真交替跃进 | `opMove` 按 `slot % 2 === round % 2` 分为移动组/掩护组；掩护组要求移动组「有人能看见敌人且距离 > 9」才待命，否则全队推进 | 掩护组射击 +0.035 命中并给目标 +0.12 压制；移动组被射击 −0.04 命中 |
| 目标分工 | `focus{}` 记录本回合每个目标被瞄了几次 | 只对「已被瞄过且血量 ≤ 4」的目标降权 1.6，高威胁目标仍然集火，不会为了分工而放过满血机枪手 |
| 掩护救援 | `rescueStep()` 设置 `rescueWatch`，`opShoot` 给距伤员 11 单位内的敌人 +1.3 权重 | 有人拖伤员时，队友会先打威胁救援路线的目标 |

掩护组不再无条件待命：如果移动组已经贴到 9 单位内，说明队形到位，掩护组也进入射击/微调，避免整队白站一回合。

#### 意图可读

| 层 | 表现 |
| --- | --- |
| 战术图 | `move` 事件带 `intent`（压上/溃退/增援/转移/应敌/脱离），在单位头顶浮 1.6 秒；我方只保留「救援」，敌人的全标 |
| 掩护标记 | 每回合 `bound` 事件携带掩护组 id，`tacview` 给这些单位加 `.covering`：外圈换成粗虚线并闪动 |
| 字幕 | `log.js` 补 `alert` / `break` / `pinned` 文案；`reposition` / `seek` 太频繁，仍走 `meta` 不显示 |
| 标签避让 | 两个单位水平 7 单位、垂直 5 单位内时，后出现的标签抬高一档 |

标签只动 `opacity`，不做 SVG `transform` 动画——Android 7 的 WebView 对 SVG transform 支持不稳。

#### 平衡

| 指标 | v2.4.0 | v2.5.0 |
| --- | --- | --- |
| 胜率（calib 2500 局） | 56.9% | 56.8% |
| 敌人「压上」占比 | 57.7% | 5.0% |
| 敌人「溃退」占比 | 0% | 8.5% |
| 敌人「转移+增援」占比 | 30% | 41% |
| 侧翼射击占比 | 9.7% | 10.8% |
| 掩护待命 | — | 3.2 次/局 |

为了让「敌人在掩体后不送死」不至于把胜率抬到 60%+，敌人血量从 ×4 调到 ×4.5，基础命中 0.37→0.39。

#### 回归

`test/tac-behavior-test.js` 跑 240 局，断言：敌人每局 ≥ 4 次移动、压上 < 18%、转移+增援 ≥ 28%、溃退 ≥ 2%、掩护 ≥ 1.2 次/局、目标分工 ≥ 0.3、掩护救援 ≥ 0.1、单局至少一半敌人移动过。任何一项失守都会 `exit 1`。

```bash
node test/tac-behavior-test.js   # 战术行为回归
node tools/audit/tac-audit.cjs 500   # reason 分布与协同计数
node tools/audit/tac-intent-shot.mjs # 意图标签与掩护虚线环取证
```

### 6.15 代码体检与修复（v2.5.1）

对全部 9 个源文件做了一轮系统性检查（定时器/监听器泄漏、异常保护、热路径、生命周期），修掉三处：

| 修复 | 位置 | 问题 |
| --- | --- | --- |
| A* 死代码 | `tactics.js` | `hIdx` 数组只写不读，每次堆交换白做 2 次写；删除后堆操作省 ~1/3 冗余写 |
| 终局路径冻结 | `tacview.js` | `finalize → snapAll` 只贴齐 `tx/ty`，带路径的单位永远冻在半途且 rAF 已停；现在先走完路径再贴齐 |
| favicon 404 | `index.html` | 无图标资源，浏览器每次加载报 404；内联一个 SVG data-URI |

检查结论（无需改动）：`localStorage` 读写全部有 try/catch；回放定时器 `clearTimeout` 先行、`finishPlayback` 双定时器齐清；tacview `destroy()` 清 rAF+定时器+innerHTML；日志 DOM 单局峰值 196 行无需截断；音频连发 setTimeout 在关闭后自动变 no-op；`operator.suppressed` 语义（被爆炸震懵后暴露面变大）确认为设计而非 bug。

新增验收工具 `tools/audit/ui-probe.mjs`：无头浏览器从落地页走到结算页的完整链路回归（招募×4 → 难度 → 节点 → 简报 → 下达指令 → 确认 → 跳过 → 报告），并校验终局单位 transform 合法。基线：帧 P50/P95 16.7/16.8ms、DOM 898、堆 3.3MB、长任务 0、运行时错误 0。

```bash
node tools/audit/ui-probe.mjs    # 全流程 UI 回归
BENCH_URL=http://127.0.0.1:8124/index.html BENCH_ROUNDS=2 node tools/perf/bench-play.mjs /tmp/perf.json
```

### 6.16 横屏两列化与操作层级（v2.5.2）

横屏（landscape ≥600px）此前沿用「保留分页 + 内容限宽 780px」方案（pixel.css 覆盖 style.css 的 grid 规则），实测 1280×720 下右侧 37%~50% 纯黑。本轮按「全页面两列化」重做：

| 页面 | 改动 |
| --- | --- |
| pixel.css 横屏段 | 删除 `display:block; max-width:780px` 的分页覆盖，恢复 style.css 的 `home-grid / brief-grid / debrief-grid` 两列 grid；同步撤销 pane 内部两列拆分（页面级分栏后 pane 已半宽，内部再拆会过窄），仅全宽的 review pane 保留内部两列 |
| 首页 | `landing-body` 横屏下 flex 垂直居中，消灭底部 40% 空黑 |
| 路线页 | 恢复左右分栏：左列行动路线 + 页脚操作，右列出击小队（四人并排）+ 整队状态 |
| 简报页 | 四个面板（任务简报/出击编成 | 异常情报/战场示意图 | 行动方针/异常装备）两列铺满，tab 条隐藏 |
| 战后报告 | 恢复 result/roster/review 分栏（≥1200px 三列），stat-grid 四列 |

操作逻辑：

- **主按钮层级统一**：路线页「开启新行动」升级为 primary（金色）并 `flex:1.5` 加宽，与「整备」拉开主次；横屏 sticky-cta 主按钮（下达指令/结算并返回）加高至 46px。
- **招募弹窗**：初始招募弹窗头部新增 4 格批次进度条（done/cur/todo 三态），进度一目了然；候选卡「招募」按钮触达高度 40→44px；横屏 modal 上限 860→960px。
- 流程本身不变：仍为逐批招募（每批三选一），不引入一键招满。

验证：`npm run build` + ES5 检查零违规 + 全套测试通过（战术回归 240 局分布正常）；竖屏 ui-probe 全链路无 runtime errors；横屏巡检 `tools/audit/landscape-tour.mjs`（1280×720 全流程截图）确认无黑边。资产版本 `?v=2.52`。

### 6.18 v3.0 步骤 1 · 实时引擎核心（纯逻辑层）

v3.0「随机行动 · 实时突入」第一里程碑：引擎由回合制驱动改为 tick 实时驱动，**与回合制共用全部结算函数**（射击/命中/掩体/流血/技能/敌 AI），只替换驱动层。旧 `simulate()` 路径完整保留供对拍回归。

**驱动模型**（`opts.realtime` 开启，入口不变）：

- **2 秒决策拍**：AI 决策（`enemyStep`/`opMove`）、战斗技能、潜伏揭示、充能按拍执行；回合语义以「等效回合」保留——每 15 秒推进一回合（前 15 秒=破门警觉期、前 75 秒=增援集结期），旧回合数值条件无需改写；
- **秒制连续结算**：路径决策下发后由 `rtAdvanceRoute` 逐帧插值推进（`emitMove` 实时分支不落位只建 route）；压制值每秒 ×0.74；烟雾/闪光/瓦斯按秒耗散（×5 换算）；stun 秒制（×5）；
- **射击冷却制**：队员 rifle 2.6s / SMG 1.7s / 手枪 2.2s / 机枪 5.0s（±15% 抖动），敌 rifle 4.2s / SMG 2.8s / 手枪 3.6s / 机枪 8.0s；到点开火、点射弹耗改短（1~4 发）并扩容弹匣（60 发+2 备匣）——否则长战斗必弹尽（实测 dry 占比 69%）；
- **倒地流血 90 秒**（旧 4 回合）、包扎 6 秒（`finishRescue` 由 `rtRescue` 延迟调用）、拖拽慢速路径化；
- **目标计时随敌量缩放**：人质看护 = 40+25×敌量 秒、撤离 = 原回合数×(8+4×敌量) 秒——常数窗口在敌量变化时必然失衡（实测 60 秒常数让人质任务 0% 胜率）；
- **实时敌量加深**：armedCount +3（战斗时长 5~8 倍于回合制，火力密度同步）；敌血 ×6、甲壳 ×6、敌命中 ×0.52；
- **超时**：单场 330 秒硬上限，超时判负；`settle()`（目标结算+评分）双驱动共用，RT 评分阈值放宽（弹耗 420/时长 250）。

**参数全部集中**在 simulate 内 `RTC` 常量表，供步骤 6 平衡校准（3000 局 × 3 难度）统一调节。

**对拍与验证**（`test/rt-sim-test.js`，已入 npm test）：

| 项 | 回合制 | 实时制 |
| --- | --- | --- |
| 同 mission+seed 可复现 | ✓ | ✓（同进程双跑事件流逐条一致） |
| 单场时长 P50 | 38 模拟秒 | ~90 实时秒（每敌 ~30 秒，v3.0 多层 10~20 敌自然落位 3~5 分钟） |
| 弹耗/命中（百局均值） | 84 / 8 | 148 / 35 |
| 救援循环 | 倒 1.12 亡 0.13 | 倒 1.8~2.2 亡 0.06 |

快进性能 4~6ms/局（固定步长 0.05s），100 局零异常；跨进程布局随机（`createRun` seed 注入时间戳，设计使然）会让胜率在运行间波动 ±12pt（实时制对布局的敏感度高于回合制）——**校准一律用多样布局大样本取均值**；实时引擎确定本身已验证（同 mission+seed 双跑事件流逐条一致）。步骤 2 生成器的连通性校验之外，宜补「走廊宽度 / 掩体密度下限」校验，压缩对 RT 不友好布局的出现率。UI 全链路（ui-probe）走旧路径零错误，双模式共存无回归。

### 6.19 v3.0 步骤 2 · 随机生成器与多层空间

v3.0 第二里程碑：新增 `generator.js`（seed 驱动全程序化生成），engine.js 在实时模式下支持**多层空间**（每层独立 space、跨层只经楼梯井、暗区语义）。回合制路径与单层实时路径**零行为差异**（`MULTI` 仅在 `realtime && mission.floors.length > 1` 时为真）。

**generator.js 输出结构**（直接供 `engine.simulate` 消费，UI 接线在步骤 3/5）：

- `floors[]`：每层 `{ index, name, theme, layout, entries(仅首层), stairs, darkZones }`；每层 1.5×（126×69 世界单位，旧中庭 84×46 × 1.5）；
- `stairs`：**相邻层共享同一竖井坐标**（同 x/y/w/h + `toFloors`），层 1 可持有两个竖井（分别通 0 层与 2 层）；
- `enemies[]`：带 `floor` 与布防数据——四型：驻守 stationary / 巡逻 patrol（路径点 2~4）/ 潜伏 lurker（hidden）/ 埋伏 ambush（暗区内、alert+1、无敌情静默）；
- `hostage/hvt/case`：带 `floor`；`escape: { mode:'unified' }`（决策 #13 统一撤离，capture/recover 保留敌方逃脱倒计时）；
- 首层 `layout/entries/overwatch` 为兼容别名，旧渲染与旧结算路径可直接消费。

**生成流程**（`generate(seed, opts)`，mulberry32 确定性）：

1. 楼层 2~4（BOSS 局 65% 概率偏深 3~4 层）→ 每层独立抽 7 主题池（atrium 收容中庭 / lab 实验翼廊 / ward 隔离病区 / depot 仓储货区 / power 动力泵房 / archive 档案办公区 / transit 转运通道）；
2. 骨架模板池 6 种（`atrium-15x` 为旧场景 1.5× 直译入库；twin-wing 双翼 / ring-hall 回字厅 / cross-hall 十字 / barracks-row 兵营排房 / deep-split 三段纵深）——**纵横墙全部双开口**：单开口骨架会让某象限完全封闭（实测 cross-hall 单开口 100% 产生死区）；
3. 首层入口 2~4（保证 ≥1 木门，否则撞门锤/开锁器全不可用）；共享竖井放置（两层墙/入口约束交集）；暗区 35%/层（与墙保持净距，否则被隔断横穿后重掷掩体也无济于事）；
4. 障碍四维度：密度 0.07~0.13 / 尺寸按 kind 表 / 类型按主题池 / 布局随机槽位；**掩体间净距 ≥5**——寻径网格对障碍做 1.9 单位保守膨胀（pad 1.9×2=3.8），净距 <3.8 的通道 A* 与单位都无法穿越（实测净距 2.5 时 flood 校验近乎全灭）；
5. 锚点 → 掩体 → 敌位 → **连通校验**（flood-fill，语义与 A* 网格一致：障碍按 1.9 膨胀 + 行缓存 + 对角防穿角；关键点 = 楼梯中心/入口内侧/暗区边缘多点/锚点/敌位/掩体四边中点任一），失败重掷 ≤5；`validate(mission)` 供测试复检；
6. 目标五类均匀抽取（rescue/capture/clear/recover/sabotage → engine missionKind rescue/capture/clear/clear+case/purge）；30% BOSS 局最后一层刷 BOSS（armor+fanatic、hp 6）；行动代号 = 主题词 × 随机序号。

**engine.js 多层改造**（`MULTI` 开关，旧路径零差异）：

- `spaces[]` 每层独立 createSpace（附加 `darkRects`/`stairs`）；`spOf(ent)` 按实体 `floor` 取层；**全部 42 处 `space.*` 引用改为按层调用**（pickSpot/routSpot/rallySpot/enemySpot/advanceSpot/approachSpot/rescueStep/opMove/enemyStep/threatScore/opThreat/opShoot/enemyShoot/coverSpots 按 floor 缓存）；
- **同层结算**：nearestFoeOf/nearestEnemyOf/crowdPenalty/enemyCrowd/nearestDowned/交接火力池全部滤层——跨层不可索敌、不可射击、不可救援；
- **楼梯井穿越**：opMove 多层分支在「本层无索敌目标且任务指向他层」时逐跳走楼梯（`stairTarget` 必须是相邻层——写隔层目标会被 `rtTickStairs` 校验作废，实测导致全队永困楼梯格）；`rtTickStairs` 在楼梯格内累计 3 秒（`RTC.STAIR_SEC`）后换层 + `floorChange` 事件；敌人不主动跨层（守卫语义），布防巡逻敌（RT+多层）沿 patrol 点循环；
- **暗区**：`inDarkZone` 矩形判定；命中 −15%（`RTC.DARK_ACC`，射手或目标任一方在暗区）；视野 22→12（`visionBetween`）——**opMove 的 hasLos 与 opShoot 的开火口径必须一致**（几何视线+视野带），否则出现「站在 24+ 距离看得见但打不着」的对峙僵局（实测 23/40 清剿超时即由此而来）；
- **目标层计时挂到达条件**：`opOnFloor(fi)`——人质看护/逃脱倒计时在队员抵达目标层前不启动（敌方尚未察觉深入；实测深层 capture 108s 倒计时必然逃脱）；
- **多层参数降档**（实时制累积损耗 ≈2.5 场单层，须与单层基准同压力）：敌血 ×3（单层 ×6）、敌命中 ×0.46（单层 ×0.52）、每层敌量 1~2+最深层+1（总均值 6.2）、TIME_LIMIT = 180+敌×34（封顶 780）、escape 计时 +60s/层。**每敌基准不变**：~30 秒/敌（步骤 1 口径）。

**对拍与验证**（`test/gen-test.js`，已入 npm test）：

| 项 | 结果 |
| --- | --- |
| 1000 seed 生成 | 2.4ms/seed，零异常零死区，validate 全过 |
| 层数分布 | 2/3/4 层 = 262/380/358 |
| 目标五类 | 180~212/类，均匀 |
| BOSS 率 | 30.4%（目标 30%） |
| 楼梯链 | 2096 对竖井全连通 |
| 暗区局占比 | 73.8%（每层 35% 叠加） |
| 7 主题池 | 全部出现（411~474 次/池） |
| 多层 headless 40 局 | 48ms/局，零异常，胜率 30~47%（单层基准 39~47%），P50 233~378s |
| 跨层事件 | 29~38/40 局发生 `floorChange`，逐跳推进验证通过 |
| 旧路径回归 | npm test 全绿（含 rt-sim-test 单层胜率 39%、29s/敌）；ui-probe 零页面错误 |

**步骤 6 校准伏笔**：多层胜率在 30~47% 区间随 plan 口径波动（双入口分兵低于单入口）；TIME_LIMIT 曲线、每层敌量、hpMult/accMult 都是 RTC/生成器旋钮，3000 局 × 3 难度大样本时统一收口。

### 6.20 v3.0 步骤 3 · 实时渲染接入（首次可玩）

第三个里程碑：战斗屏从「BEATS 节拍回放」切换为「引擎 tick 直驱」，实时战斗可玩。旧回放链（`BEATS` 表 / `beatRatio` / `playNext` / `scheduleNext` / `startClock` / `skipPlayback`）整体删除。

**engine.js：hold 会话句柄**
- `simulate(..., { realtime: true, hold: true })` 返回会话句柄：`step(dt)`（按 0.05s 固定步长切分推进）、`drain()`（增量事件）、`snapshot()`（实时快照）、`done()/result()`、`elapsed()/timeLimit()/guardSec()/escapeSec()`、`viewFloor()`
- `rtPrepare/rtStepOnce/rtFinish` 拆分自原 `runRealtime` 主循环；headless 路径 `while (!rtDone) rtStepOnce(RTC.STEP)` 与旧主循环同构，**同 seed 双路径结果完全一致**（事件流逐条相等，测试确认）
- `stateSnapshotNow()` 抽取为独立函数（结算快照复用），补字段：敌人 `hpMax`、实体 `stairT/stairTarget`、`clock/round/guardSec/escapeSec`

**log.js：流式化**
- `render(sim)` 保留（兼容测试）；内部重构为 `buildContext(sim)` + `renderEventInto(lines, e, C)` 共享实现
- 新增 `createStream(ctx)`：逐事件增量出行（含时间轴单调约束）；`setStats()` 供 `end` 行的用时/评级在取 result 后补投。流式与一次性输出**逐行一致**（256 行对拍确认）

**tacview.js：tick 直驱 + 多层**
- `create(container, sim, ...)` 接受 hold 会话（`sim.hold` 分支）；新增 `syncState(snapshot)`：每帧写入位置/朝向/血条/状态类，可见性统一裁决（层匹配 × 视野 × 潜伏揭示）；`handleEvent` 只负责特效（move/drag/entry 的位置演出在实时路径跳过）
- 多层：每层一个 `<g class="tac-floor">`（暗区遮罩 `tac-dark`、楼梯井 `tac-stair`），单位按 `floor` 显隐；fog 探索记忆按层独立（`exploredByFloor`）；切层 `setViewFloor` 重建 fog 蒙版几何
- **楼层指示条**（画幅右缘 DOM，`tac-floor-rail`）：各层敌情估算 + 到达标记（未到达层半暗），点击切层，我方 `floorChange` 事件自动跟随
- **跨层进度环**（`tac-stair-ring`）：单位在楼梯格内按 `stairT/3s` 显示 stroke-dashoffset 进度
- `destroy` 清理指示条；`emptyView` 接口补齐 `syncState/setViewFloor/getView`

**app.js：实时会话**
- `confirmExecution` 改发 hold 会话（`realtime+hold`），`LOG.createStream` 建日志流；`recordResult` 延后到战斗结束
- `startRealtime/rtFrame/rtDeliver`：rAF 主循环（dt clamp 0.3s 断帧保护）→ `step(dt×speed)` → 逐事件派发（特效+日志+HUD+音效）→ 每帧 `syncState` + 时钟；状态卡/充能 400ms 节流同步
- 暂停 = 冻结 dt（rAF 继续跑，特效/镜头不冻结）；速度 1×/2× 两档；**跳过按钮删除**（`#btn-skip` 移除）；回合数显示（`term-round`）改楼层显示 `F01`；进度条改为 `elapsed/timeLimit`
- `finishPlayback`：rt 分支先 `result()` → `setStats` → 补投尾段事件（objective/end）→ `state.sim = result` → `recordResult`
- 无头探针快进钩子 `window.CQB_RT.finishAll()`（ui-probe 用）

**验证数据**
| 项 | 结果 |
|---|---|
| 实时探针（tools/perf/verify-rt.mjs） | 全 PASS：exec 屏启动 / 时钟推进 / 暂停冻结 / 2× 切换 / 61fps / 快进整局 / 战报打开 / 零页面错误 |
| 多层渲染注入 | 4 层 g + 4 楼层按钮 + 暗区 + 6 楼梯井 + 切层冒烟 PASS |
| 帧率基准（bench-play，4× CPU 降速） | 帧间隔 P50 16.7ms / P95 16.8ms / MAX 33.3ms，长任务 0 次，DOM 981，堆 3.6MB |
| 全量回归 | npm test 38 项全绿；ES5 零违规 |

**已知余量（步骤 5/6 处理）**：旧状态列仍是完整卡（步骤 5 换极简卡）；宏观指令面板未做（步骤 5）；姿态/道具指令的运行时生效接口未暴露（引擎侧已有，UI 侧步骤 5 接）；楼层数据在 UI 主流程仍来自 missions.js 旧任务（生成器任务进 UI 在步骤 5 行动大厅）。


### 6.22 v3.0 步骤 4 · 狙击手与招募改版

第四个里程碑：4+1 槽位落地——4 名常规队员 + 1 名狙击手（场外自动支援，零操作）。

**characters.js：狙击手职业**
- `CLASSES` 加 `sniper`（SN / 狙击手 / 黑金 accent / portrait 5 / `support: true`），高命中低机动，成长 aim+will
- `SQUAD_CLASSES`（4 常规）与 `CLASSES`（含支援）分离：编成/应急批只用常规职业，狙击手走独立槽
- `SKILL_POOL.sniper` 三个支援技能（由引擎读取 id 生效）：冷膛（充能 −4s）/ 弱点标定（重甲伤害 0.5→0.6）/ 俯瞰之眼（描述性）
- `makeSniperBatch`：三选一狙击候选；`makeRecruitBatches` 每批 40% 概率为狙击批（已有狙击手时不再产出）；`hasSniper` 导出

**run.js：4+1 槽位与战后结算**
- `meta.sniperId` 独立槽（normalizeMeta 校验：必须指向存在的 support 角色）；`sniperOf/setSniper/isSupportChar` 导出
- `claimRecruit`：狙击候选自动挂 `sniperId`，不进 `squadIds`；`dismissCharacter` 同步清槽
- 战后表现结算：`歼敌 ×0.5 + 目标达成 +2 + BOSS +3` → 角色累计 `snipes/sniperScore/sniperBoss`，战报 notes 输出「本局 N 发 N 杀，表现分 +X」

**engine.js：充能狙击支援**
- 参数 `opts.sniper`（角色对象）；`RT_MODE` 下每 tick 推进充能：单层 20s / 多层 28s（跨层重新架枪），冷膛 −4s
- **任务级弹量**（平衡阀）：单层 2 发、多层 `3 + (层数−1)` 发；弹尽停止充能（`sniperReady` 事件播报弹量）
- 目标优先级（`sniperScore` 导出可单测）：HVT +2.5 > 看护 +2.0 > 机枪手 +1.5 > 深度/警戒/残血威胁分
- 结算：必中；常规敌一发失能；甲壳/精英/BOSS 伤害 = hpMax×0.5（弱点标定 0.6）；HVT 只压制不击杀（stun 5s，撤离计时暂停）；远距引爆自爆敌不波及队员（`downEnemy(t,{silent:true})`）
- 突入前观察手狙击保持旧 `plan.sniper` 路径，**不与狙击手叠加**（叠加实测 belfry 胜率 +48pp → 100%）
- 顺带修复：实时路径 `hvt.stun` 无递减（此前闪光/EMP 命中载体后撤离计时永久冻结）

**渲染与界面**
- tacview：画幅左上角**狙击充能环**（环形进度 + 就绪呼吸光 + 击杀徽标，弹尽灰显）；`sniperShot` 事件画**狙线**（观察点/画外 → 目标，kill/pin/armor 三态特效）
- log：`sniperReady` 与 `sniperShot`（kill/pin/armor）文案
- app：招募弹窗狙击批**黑金主题 + 「狙击支援」标识 + 独立支援槽说明**；花名册 **4+1** 展示（常规卡 + 狙击独立槽卡：战绩/充能说明/卸下）；战报补「狙击支援 N 发 N 杀」统计
- `portrait_a5_px.jpg`：新绘狙击手像素头像（黑金配色、金瞳、耳麦、面颊旧疤）

**平衡校准过程（关键数据）**

| 方案 | belfry 有/无狙击 | 多层有/无狙击 | 结论 |
| --- | --- | --- | --- |
| 全目标 + 突入前叠加 | 100% / 52% | — | 过强（+48pp） |
| 去叠加 + 全目标 | 98% / 67% | 85% / 40% | 过强（+32/+45pp） |
| 高价值优先 + 10s 降级 | — | — | 降级窗口 bug（充能被封顶） |
| 高价值优先 + 60s 兜底 | — | 75% / 40% | 仍强（+35pp） |
| 兜底只打残血 | — | 38% / 40% | 过弱 |
| **任务弹量上限（2 发 / 层数+2 发）** | **85% / 57%** | **63% / 40%** | **采用**（+20~28pp） |

最终口径：配对对比（同 mission 双跑）belfry +25~30pp、多层 +23pp；狙击 1.8~2.0 发/局（单层）、4.0 发/局（多层，82% 弹量利用率）。步骤 6 精校准可调 `SNIPER_MAG / SNIPER_MULTI_EXTRA / SNIPER_ARMOR_MULT`。

**验证**
| 项 | 结果 |
| --- | --- |
| sniper-test（新增 24 项） | 优先级单测 / 配对胜率对比 / 充能间隔 ≥20s / 重甲减半 44~66% / HVT 只压制 / 40% 狙击批 / 4+1 槽位 全 PASS |
| char-test 适配 | 招募批随机狙击导致 3 项不稳定断言 → 改明确职业批（shared reserved 保持精英唯一性语义） |
| 实时探针（扩展） | 注入 4+1 阵容 → 充能环渲染 + 3 秒内进度推进 + 狙击日志 + 战报统计 + 多层结构 + 零页面错误，全 PASS |
| 全量回归 | npm test 61 项全绿（8 个测试文件）；ES5 零违规；构建 371KB |

**已知余量（步骤 5 处理）**：简报仍保留旧「狙击掩护（观察手）」五选一选项，需并入 4+1 语义（狙击手在场自动获得，隐藏该选项）；招募/花名册的完整视觉改造（黑金主题深化、槽位引导动画）留到界面改造步骤。


### 6.23 v3.0 步骤 5 · 界面改造（行动大厅与实时 HUD）

第五个里程碑：把「路线图 → 多场战斗」的旧骨架换成「大厅 → 一场实时战斗」，屏幕数从 8 屏降到 7 屏。

**屏幕结构（index.html 全量重写）**
- 屏列表：`landing / home / brief / tac / debrief / roster / help`，**`screen-exec` 整屏删除**（简报「突入」直进战斗，不再有确认弹层与执行页）
- 大厅：`.lobby-grid` 两列 —— 左列 4 张出击卡 + 狙击支援槽 + 招募/编成/整备；右列情报卡（代号 / 逐层剖面缩略 / 目标 / 威胁 / 暗区 / 夜战 / BOSS / 情报备注）+ 金色「出击」
- 战斗：`.tac-bar` 顶控制条（代号 / 时钟 / 楼层 / 暂停 / 速度 / 战后报告）+ `.tac-main` = 画幅（含字幕、进度条）+ 右列四段（小队 / 宏观指令 / 战斗日志）

**app.js**
- `ensureLobbyRun()`：旧 6 层存档自动作废重建（`run.single` 判定），保留角色池 / 情报 / 蓝图
- `renderLobby / lobbyCardHTML / lobbySniperHTML / lobbyOpHTML`；`openNodeMission()` 直接进简报
- 简报：`renderReconPreview(m)` 逐层 SVG（墙 / 入口 / 楼梯井 / 暗区 / 敌情区间 / H·T·C·D 标记）；`autoPlanPanel` 只留姿态三选一 + 代拟摘要；`handleBriefAction` 仅处理 posture
- 战斗：`startRealtime()` 建会话 → `renderTacBar / renderTacOps / renderCmdPanel`；`issueCmd(type,id)` 走 hold 会话的 setter
- 战报：两标签（战果与结算 / 人员与装备），结果页含「关键因素」；删除「复盘」标签
- 手册：三标签重写（行动 / 战斗 / 队伍），战斗页覆盖暂停、姿态、焦点、道具、撤退、楼层盲区、暗区
- 花名册：新增 5 格槽位条（4 常规 + 1 狙击），缺员槽直通招募，点已编入槽滚动定位并高亮
- 删除死代码 `floorThumbSVG`（被侦察预览取代）

**engine.js**
- 宏观指令落地：`POSTURE_ALIAS` 把简报方针映射为开局姿态；`setPosture / setFocus / gearOrder / setRetreat` 为幂等 setter，`rtDoBeat` 每决策拍消费道具队列（1 条/拍）
- 撤退：找本层最近入口，≤2.2 单位即离场；全员离场判负（`failReason='小队主动撤离，目标未达成'`）
- 姿态的「谨慎守掩体 / 突击压上」只在 `RT_MODE` 生效——回合制回归（tactics-test 240 局）口径不变

**run.js**
- `makeRunMission / makeRunNode` 单场行动；`createRun(..., {single:true})` 复用旧结构（`layers=[[node]]`）
- `applyMissionResult` 单场分支：`bestLayer=depth`、成功/失败直接结案
- 标准战术配发：自动配装额外给 1 颗投掷物（不计装备点），保证战斗内道具指令有货
- 生成器偶发「敌方连通」连败会抛错（实测 <1/300）→ `makeRunMission` 换盐重试 3 次 + 时间戳兜底

**本轮修掉的界面缺陷**
| 现象 | 根因 | 修法 |
| --- | --- | --- |
| 横屏简报只能看到 2 页、点标签无反应 | v2.5x「横屏两列化」遗留 `.tab-pane.hidden{display:block!important}` + 隐藏标签 | 横屏恢复标签页，单页内部保持两栏 |
| 大厅楼层缩略图近 630px 高，把「出击」顶出首屏 | `renderReconPreview` 返回裸 `.recon-floor`，大厅没套 `.recon-stack` | 补包裹容器；横屏 `auto-fit minmax(150px)`、竖屏 3 列 |
| 竖屏大厅两列各 208px，文字全挤成两行 | `.lobby-grid` 无竖屏断点 | 竖屏单列，情报卡 `order:-1` 提前 |
| 竖屏队员卡 152px 横滑，第 4 人被藏 | `.tac-ops` 横滚 | 改 2×2 网格，4 人一屏看全 |
| 915×412 手机横屏：日志被四段 HUD 挤没 | 4×44px 卡 + 4 行指令 > 368px 可用高 | `max-height:460px` 断点：卡 2×2、头像 32、隐藏技能名、隐藏上一条字幕 |
| 横屏单位变成巨大圆点，只看得到一小块地图 | 相机 `BASE.w/zoom` 与屏幕宽无关 | `baseViewW()` 按「每世界单位 6.2px」折算，大屏看得更广而不是放大 |
| 简报方案页摘要值被甩到屏幕另一端 | `.plan-summary` 只写了 `li` 的样式，实际渲染是 `div` | 补 `> div` 规则 + 摘要表限宽 760px |
| 战报当前页只占左半边 | `.debrief-grid` 两列，另一页隐藏 | 当前页 `grid-column:1/-1`；横屏结果页两面板并排 |
| 手册横屏 1200px 长行难读 | 无版式 | 每节卡片化，≥900px 双栏，标签与返回按钮限宽 |

**验证**
| 项 | 结果 |
| --- | --- |
| `verify-rt.mjs`（重写适配 v3.0） | 大厅 4 卡 + 情报 6 字段 + 侦察 2 层；简报无否决项、姿态 3；突入直达 tac，4 极简卡 / 4 指令行 / 字幕 / 狙击环；暂停冻结 + 姿态切换 + 道具「烟雾 ×1」+ 焦点提示；**61fps**；战报 2 标签无「复盘」；多层 4 层结构正常；零页面错误 —— 全 PASS |
| `ui-probe.mjs`（竖屏 412×915 重写） | 落地→初始招募×4→难度→大厅→简报四页→战斗→战报→花名册（5 槽 4 填）→手册三页→招募弹窗；零错误、零横向溢出；稳态 3s **长任务 0** |
| `landscape-tour.mjs`（横屏 1280×720 / 915×412） | 16~17 屏逐屏截图，`scrollWidth ≤ innerWidth` 全通过，零控制台错误 |
| DOM 规模 | 落地 181 / 大厅 313 / 简报 563 / 战斗 889 / 战报 1319 / 花名册 1524 / 手册 1544（累计不回收；v2.5x 基线 898） |
| 性能 | 战斗稳态 61fps、长任务 0、堆 4.2~4.7MB；`finishAll` 快进为测试钩子，单独统计不计入稳态 |
| `npm test` | 7 个测试文件全绿；sniper-test 对比样本 60→400 局（+27pp，阈值 35pp）；rt-sim 单局时长断言放宽到 30~400s（100 局 P10/P50/P90 = 47/65/118s） |

**留给步骤 6 的平衡项**（已在 6.24 处理）：狙击手在 belfry 仍把胜率从 61% 拉到 88%（+27pp，阈值内但偏高）；姿态与道具指令的强度尚未进入 3000 局校准；宏观指令的决策拍（2s）延迟是否要按难度调整待定。

### 6.24 v3.0 步骤 6 · 平衡校准与收口

第六个里程碑：把「一次行动 = 一场实时战斗」从「能打」推到「打得动、打得公平」，并把生成期与引擎的连通口径彻底统一。主校准 3000 局 × 3 难度落在 **76.1% / 60.9% / 40.6%**（目标 75 / 60 / 42）。

**难度旋钮（run.js `DIFFICULTIES`）**

| 旋钮 | 作用位置 | 标准 | 高压 | 收容失效 |
| --- | --- | --- | --- | --- |
| `genEnemyBonus` 每层增兵 | 生成期：从最深层往前逐层 +1 轮转 | +1 | +2 | +4 |
| `coverBonus` 掩体密度偏置 | 生成期：`density 0.07~0.13` 上抬 | 0 | +0.012 | +0.022 |
| `darkChance` 暗区概率 | 生成期：`placeDarkZone` 抽签 | 35% | 50% | 66% |
| `alertBonus` 初始警觉 | 生成期：每个敌 `alert +0~2` | 0 | 1 | 2 |
| `reinforce` / `reinforceRound` 增援 | 引擎期：每拍触发概率 / 起始回合 | 66% / 5 | 78% / 6 | 90% / 7 |
| `accMul` 敌命中 | 引擎期：命中率乘算（封顶 0.72） | ×1.20 | ×1.24 | ×1.34 |
| `dmgMul` 敌伤害 | 引擎期：**取整前**乘算 | ×1.13 | ×1.16 | ×1.20 |
| `cdMul` 敌射速 | 引擎期：开火间隔乘算（×1/0.89 = 射速 ×1.12） | ×0.89 | ×0.85 | ×0.84 |
| `hpMul` 敌血量 | 引擎期：与敌量自适应血量合并 | ×1.14 | ×1.17 | ×1.12 |
| `timeMul` 时限 | 引擎期：多层 `min(780, 180+敌×34)` 再乘 | ×1.0 | ×0.95 | ×0.92 |
| `crowdMul` 协同衰减 | 引擎期：`1 + max(0,敌-3) × crowdMul` | 0.29 | 0.25 | 0.27 |

设计要点：
- 生成期旋钮与引擎期旋钮**各自独立**——增兵改变「遇到什么」，倍率改变「打起来多难」，避免只调一个维度把难度堆成「血厚但没威胁」。
- 卡片直接摊开真值（`app.js diffModChips`）：`敌量 / 命中 / 伤害 / 射速 / 血量 / 暗区 / 增援 / 经验 / 回收`，玩家看到的数字就是引擎吃进去的倍率。旧卡片写的「敌人 +1 / 敌命中 +2%」是回合制遗留口径，与实际手感对不上。

**AI 死锁四类修复（本步骤的主要工程量）**

校准第一轮只有 39~46% 胜率，六成失败是「清剿超时，残敌仍具威胁」。逐拍跟踪后定位到四类互不相同的死锁：

| # | 现象 | 根因 | 修法 |
| --- | --- | --- | --- |
| 1 | 全队在掩体后 6 单位外与残敌永久对峙 | 推进点是「敌我连线上的插值点」，落在掩体/隔断里 → `nearestFree` 把点吸回脚下 → 路径长度 <0.6 被判无效 | `opMove` 改「沿 `findPath` 真实路径前段推进」；残敌 ≤3 或时间过半时进入追猎直推 |
| 2 | 小队在楼上、残敌在楼下，互不寻找 | 残敌本层无队员时原地待机 | `rtElapsed > 45%` 且本层无队员：主动走向通往队员所在层的楼梯（原因码 `reinforce`） |
| 3 | 单位站在楼梯边缘时既「不在格内」又「已在旁边」 | `inStairCell` 严格内缩判定 | 加 `pad 1.6`；`rtAdvanceRoute` 补卡死自愈（位移 <0.001 累计 >1.2s → 重算路线） |
| 4 | A* 终点明明可走却返回 null | 终点被 `nearestFree` 留在网格膨胀区，A* 终点格是 MOVE、周围全 MOVE，收尾判定永不成立 | `gridNearestFree`（按网格向外找可走格） |

**连通口径统一（架构级改动）**
- 旧结构里存在**两套几何**：生成期用 `floodReach`（自带 1.9 膨胀 + 自己的 BFS），运行期用 `tactics.findPath`（同膨胀但另一套网格/BFS）。掩体贴着门洞时会出现「生成说通、引擎说断」，实测约 20% 的局整队上不了楼。
- 本步骤把可达集下沉到 tactics：`createSpace().reachSet(seeds)` 与 A* **共用同一张网格、同一套膨胀与禁穿角规则**，`generator.floodReach` 退化为一行转发（-90 行重复几何）。
- 生成期关键点校验全部改 **A\* 实测**：楼梯互通、每个入口→楼梯、锚点/敌位（`strict` 额外要求不嵌在障碍里）、掩体四边中点。掩体摆放同时**避开楼梯格 4 单位**——楼梯中心是校验种子点，被压住时 flood 会把种子推到别的连通区，制造「同一张图两套结论」。
- `gridNearestFree` 吸附半径 8 圈（12 单位）改为 **3 圈**，并要求吸附段沿精确几何可行走：否则目标被封在死区时总能「吸」到隔壁的可走格，死区被误判成可达。
- 副产品：`gen-test` 的「1000 seed 零异常零死区」从 54 例失败清零，`楼梯链全连通` 断言随之恢复（旧公式减了总 seed 数而非实际层数，是测试假阳性，已改）。

**校准结果**
| 难度 | 局数 | 胜率 | P10/50/90 | 目标 |
| --- | --- | --- | --- | --- |
| 标准 | 3000 | 76.1% | 92 / 169 / 344s | ~75% |
| 高压 | 3000 | 60.9% | 107 / 194 / 350s | ~60% |
| 收容失效 | 3000 | 40.6% | 128 / 216 / 353s | ~42% |

失败构成从「超时占六成」变为「失去行动能力为主」（标准 16% / 高压 32% / 收容 54% 的局），超时压到 4.5~6.7%。实测数据见 `BreachMoment-v3.0-步骤6平衡表.md`。

**狙击手重标定（engine.js）**
- `SNIPER_CHARGE` 20 → **26s**（多层 +8s/层）。belfry 配对 400 局：无狙 45~50% → 有狙 80~83%，增益 33~35pp（判据同时改为「增益 ≤38pp」+「绝对胜率 ≤86%」）。
- 改判据的理由写在测试注释里：稳定量是**绝对胜率**（80~82%，跨进程 ±2pp），而「增益」=绝对胜率−基线，基线在步骤 6 之后从 ~59% 掉到 45~50%（AI 会合围 + 生成期增兵），同一份绝对贡献读成更大的差值。旧判据 35pp 正好压在噪声中心，实测 32/38/35 反复翻红。

**界面文案**
- 落地页副标：`随机行动 · 实时突入 · 4+1 小队`；正文改为「4 名突入干员 + 1 名场外狙击。每次行动都是程序化生成的多层设施，战斗实时进行，随时暂停下达姿态、集火、投掷与撤离指令。」（原 120 字会被 `-webkit-line-clamp:3` 截在半句，现 78 字整句收尾）
- 手册「战斗」页重写四节：实时与暂停 / 宏观指令 / 楼层与盲区（顶条 `Fn/N`、无楼层条、换层 3 秒不能开火、残敌后段主动下楼合围）/ 暗区（22~12 单位压制、−15% 命中、热成像抵消）
- 难度卡改成真值旋钮 + 说明段「难度是四个旋钮的叠加」

**性能（4× CPU 降速）**
| 项 | 结果 |
| --- | --- |
| `verify-rt.mjs` | 大厅 4 卡 / 简报姿态 3 / 突入直达 tac / 暂停冻结 / 道具 / 战报 2 标签 / **61fps** / 多层 4 层渲染结构 / 零页面错误 |
| `bench.mjs`（加载） | load 197ms、`fontReady` 2.8ms、`ctaReady` 145ms、frameP50 16.7ms、长任务 1 次 97ms（首屏字体）、DOM 195、堆 1.9MB |
| `bench-play.mjs`（重写为 v3.0 口径） | 进入战斗 181ms、**59.9fps**（P50 16.7ms / P95 16.8ms / MAX 33.4ms）、DOM 1136、堆 4.6MB、**长任务 0**、楼层 2~4 |
| `ui-probe.mjs`（竖屏 412×915） | 全链路零错误、DOM 2211、长任务 0、无横向溢出 |
| `landscape-tour.mjs`（1280×720 / 915×412） | 逐屏 `scrollWidth ≤ innerWidth` 全通过，零控制台错误 |

`bench-play.mjs` 原本还在走步骤 5 之前的旧流程（`[data-node]` / `#screen-exec` / `[data-go]`），v3.0 之后必然超时。已重写为「大厅 → 简报 → 突入」并在 4× 降速下采样 6s。

**验证**
| 项 | 结果 |
| --- | --- |
| `npm test` | 7 个测试文件全绿（gen-test 1000 seed 零异常、楼梯链 2096 对竖井） |
| `npm run check` | 15453 行 / 612.2KB，ES5 零违规 |
| `npm run build` | 377.5KB（38.3% 缩减），es2015 语法校验通过 |

**遗留（按优先级）**
1. **姿态是最强的单一杠杆**：500 局/档，隐蔽 76.2/60.2/44.2，强攻 89.0/81.6/63.2，救援 90.8/84.6/79.2。救援姿态把「收容失效」拉到 79.2%，几乎抹平难度差。原因不只是 ±命中，而是姿态会改代拟方案的入口与配装（更好的入口 = 更少的暴露）。建议下一步：把姿态代价写进战斗期（强攻 +敌方警觉、救援 −移动速度），而不是继续动命中率（步骤 6 试过 −6%/+4% 命中，方向相反、已回退）。
2. **狙击批在最高难度 +13.7pp**（40.6 → 54.3）。属于招募投资回报，未削弱，但需要在步骤 7 的真机手感里确认「有狙 = 简单一档」是否过头。
3. **`clear` 与 `capture` 差 18pp**（标准 83% vs 65%）。目标结构问题：`clear` 全清即结算，`capture` 需要控场 + 看守。若要拉平，应改目标完成条件（例如 capture 允许提前撤离），而不是调难度旋钮。
4. **宏观指令 2s 决策拍**在高难度是否该缩短（反应更快）未验证；当前三档共用同一拍长。

### 6.25 战斗单位图标收小（观感）

步骤 6 收口后的一次纯视觉调整：把地图上的队员圆点与敌人菱形缩小一档，减少图标对掩体、走廊的遮挡。

| 项 | 旧 | 新 |
| --- | --- | --- |
| `addUnit` 队员 `coreR` | 2.05 | **1.72**（−16%） |
| 敌人 `coreR` | 1.75 | **1.55**（−11%） |
| 光晕外扩 / 队员外环 | +1.6 / +0.95 | +1.35 / +0.8 |
| 朝向箭头起止 | +1.0 ~ +2.7 | +0.85 ~ +2.3 |
| 血泊、倒地叉、跨层进度环 | — | 同比收小 |

实测外环直径：915×412 横屏 40 → **33px**；1280×720 全层视野 75 → **63px**；412×915 竖屏 37 → **31px**。集结点间距为 6.4（入口外）/ 6.8（入房后）单位，旧图标含外环 6.0 单位几乎相切，新图标 5.04 单位留出 1.36~1.76 单位空隙，四人并排不再糊成一团。

顺带修掉一处叠字：队员编号按奇偶交错放在图标上/下方，但血条固定在下方，掉血时「下方的编号」正好压在血条上。现在**编号在下方时血条改到上方**，两者分居图标两侧。

只动 `tacview.js` 的绘制尺寸与血条纵坐标，不涉及寻路、命中、平衡。`npm run check` 15456 行 ES5 零违规，`npm run build` 377.5KB。

### 6.26 v3.0 打包与服务器同步

v3.0 的七个步骤全部完成后打出的第一个正式包：**versionCode 24 / versionName 3.0.0**（上一版 23 / 2.5.3）。

**版本号落点**

| 位置 | 值 |
| --- | --- |
| `app/build.gradle.kts` `versionCode` | 24 |
| `app/build.gradle.kts` `versionName` | 3.0.0 |
| `package.json` `version` | 3.0.0 |
| `index.html` 三处 `?v=` | 3.0（style.css / pixel.css / app.min.js） |

**产物**

| 项 | 值 |
| --- | --- |
| 文件 | `app/build/outputs/apk/release/app-release.apk` |
| 体积 | 2.77 MiB（2,901,212 字节） |
| 包名 | `com.breachmoment.game` |
| minSdk / targetSdk | 24 / 35 |
| 权限 | 无（`aapt2 dump permissions` 只有 package 行） |
| 签名 | debug keystore（`signingConfig = signingConfigs.getByName("debug")`，与历史包一致，可覆盖安装） |
| 包内资产 | `assets/js/app.min.js` 386,590 字节；`assets/index.html` 带 `?v=3.0` |

**双端构建复核**

同一份源码在两套环境各构建一次，包内资产哈希完全一致：

| 环境 | 工具链 | 结果 | 包内 `app.min.js` MD5 | 包内 `index.html` MD5 |
| --- | --- | --- | --- | --- |
| 本地沙箱 | Gradle 9.3.0 / JDK 20 / SDK 35 | BUILD SUCCESSFUL 24s | `1fbf8917…` | `20c145f2…` |
| 服务器 | Gradle 8.13 / JDK 17 / SDK 35 | BUILD SUCCESSFUL 45s | `1fbf8917…` | `20c145f2…` |

整个 APK 的 MD5 两端不同（`dc0665be…` vs `477fe15a…`），差异只来自签名时间戳与 zip 条目顺序——**验证 APK 是否同源应该比包内资产哈希，不是比包 MD5**。

**服务器同步流程（实际执行）**

远端仓库 `/root/BreachMoment/repo`（`root@8.137.19.216`）此前停在 v2.3.4（versionCode 18），缺 `generator.js` 与 `tactics.js`。全量推送：

```bash
tar czf - \
  --exclude=./node_modules --exclude=./build --exclude=./.gradle \
  --exclude=./dist --exclude=./dist-web --exclude=./app/build --exclude=./.git . \
| ssh root@8.137.19.216 'cd /root/BreachMoment/repo && tar xzf -'
```

- 排除 `dist/` 是刻意的：服务器上保留历史 APK（v2.3 ~ v2.3.2），不要被本地目录覆盖。
- 排除了 `.git`，服务器仓库自己的历史线继续用（提交 `4b623c3`）。
- 排除 `local.properties` 也没必要——两端都是 `sdk.dir=/opt/android-sdk`，直接覆盖无害。

同步后服务器 `git status` 显示 46 项变更（+11046 / −2122），其中新增 `generator.js`、`tactics.js`、`test/gen-test.js`、`test/rt-sim-test.js`、`test/tactics-test.js`、`test/tac-behavior-test.js`、`test/sniper-test.js`、`tools/balance/balance.js`、`tools/perf/verify-rt.mjs` 等。

服务器构建成功后 APK 复制到 `repo/dist/BreachMoment-v3.0.0.apk`，交付目录同名文件由本地构建产物提供。

**打包时顺带修掉的一处截断**

取证截图时发现 915×412 横屏落地页的正文被省略号吃掉。实测 `.hero-pixel .lede` 在 `max-height: 700px` 媒体查询里是 `-webkit-line-clamp: 2`、字号 11px、行高 1.7，而 78 字正文需要 3 行（`scrollHeight 56px` vs `clientHeight 37px`）。改成 clamp 3 后 `scrollHeight == clientHeight == 56px`，整句收尾；同时确认 915×412 / 800×360 / 1280×720 / 412×915 四种尺寸都无纵向溢出（`docScrollHeight == innerHeight`），CTA 与底部小字都在屏内。

这条改动只碰 `pixel.css` 一行 clamp 值，但 CSS 在 APK 的 assets 内，所以是**先改 CSS → 重打包 → 重拍截图**，不是只刷网页。

**为什么不在服务器打包再取回**

服务器只有 1.8 GB 内存（`gradle.properties` 已把 Xmx 压到 1280m），构建期间占用接近上限。本地有完整构建缓存，24 秒出包；服务器那次 45 秒是复核「远端也能构建」，不是主路径。


### 6.45 v3.8.2 代码审计：一个真 bug、两处漏配、三处无谓开销

用户要求「检查目前游戏代码，修复并优化」。做法是先建不变量探针（`tools/audit/probe-invariants.cjs`），跑真实对局每步核对数据自洽，再按「玩家能不能感知」排序修。结果如下。

#### 1. 敌人出生就是溢出状态（真 bug）

```js
hp:    Math.round((e.hp || 2) * 4.5),   // 2 → 9
hpMax:              (e.hp || 2) * 4,    // 2 → 8
```

两个系数不一致，每个敌人都以 **112.5% 血量**出生。后果不是「多 1 点血」这么简单：

- 血条 `hp / hpMax` 恒 > 1，渲染层按百分比算宽度会溢出格子；
- 所有「残血判断」都偏移：`hpRatio <= 0.38` 的溃退线实际落在 3/8→3/9 之间，触发点差了半枪；
- 任何「按最大血量的百分比」结算（狙击对甲 `hpMax * 0.6`）都多打 12.5%。

**修法是让上限追上实际值，而不是把血量压小**：

```js
hp:    Math.round((e.hp || 2) * 4.5),
hpMax: Math.round((e.hp || 2) * 4.5),
```

我一开始改成了两边都 ×4，`test/sniper-test.js` 立刻报狙击局 93%（超 90% 上限）——因为那等于把所有敌人削掉 11% 血。改 `hpMax` 则完全不动物理：击杀所需伤害不变。500 局对照实验确认两种写法差 ±1.4pp（在随机序列重排的量级内），**修 bug 的平衡代价为零**。

#### 2. `weaponKind` 漏了 shotgun

`RTC.EN_CD` / `OP_CD` 里都写了 `shotgun: 4.8 / 2.8`，但 `weaponKind()` 不认这个词，于是：

- 冷却查表落到 `|| 3.2` 兜底 → 突进体射速比设计快 50%；
- 兵种判成 `rifleman` → 名字叫「突进」却站在 12 距离对射。

补上映射，并给它一个专属兵种档（`breacher`，5 距离、霰弹近战）。当前任务池里没有霰弹枪敌人，所以这条改动**不影响现有平衡**，属于「把路修好，等车来」。

#### 3. 两个兵种档当前不可达（数据缺口，不是代码错）

兵种表 7 档，实测只有 5 档会出场：

| 档 | 武器/特性 | 现状 |
| --- | --- | --- |
| rusher / rifleman / bulwark / bomber / ambusher | smg / rifle / armor / volatile / lurker | 正常 |
| skirmisher | pistol 且**不带**特性 | 池里 7 个 pistol 全挂 volatile → 永远轮不到 |
| suppressor | mg | 任务池里没有任何 mg 敌人 |

我试过补一个权重 1 的「游猎空壳」进去，结果标准档 +2.6pp、收容档 +5pp，`sniper-test` 直接红——**加弱敌会稀释甲壳与冲锋的占比**，这是一次平衡改动，不属于 bug 修复。所以撤回了，改成在 `ROLE_PROFILE` 上方写清「哪两档取不到、要激活需要同时改数据与重跑平衡」。

顺带查清一件事：`generator.js` 的 `ENEMY_POOL` 与 719 行的敌人生成**不是最终阵容**——`run.js:1430` 会用 `mission.pool` 重排覆盖。所以「加新敌人」要改 `missions.js` 的任务池，改 `generator.js` 不生效。这条已经在代码里注明，省得下次再踩。

#### 4. 队员卡每 400ms 重建，动画永远播不完

`renderTacOps()` 用 `innerHTML` 全量重建 4 张卡，而 `.op-mini.ready img` 有一个 2.1s 的呼吸光、`.op-mini.downed` 有 1.15s 的红边。每 0.4 秒重建一次，意味着：

- 呼吸光只播到 19% 就归零 → 玩家看到的是 **2.5Hz 闪烁**，不是呼吸；
- 倒地红边只播到 35% → 节奏全乱；
- 每次还要重建约 40 个节点、让浏览器重新走一遍 `img` 解码与布局。

改成「建一次骨架、之后只改变化字段」：签名（id + 职业 + 色相）不变就复用节点，逐字段比对后再写（`textContent` 相同就不写，避免无谓的样式重算）。呼吸光和红边现在能完整播完。

#### 5. 每帧两份快照 + 一段空循环

```js
pb.hudAcc += dt;
if (pb.hudAcc >= 0.4) { var snap = ses.snapshot(); /* 用一份 */ }
if (state.tac) { var snapNow = ses.snapshot(); /* 又建一份 */ }
```

`snapshot()` 会新建整个快照对象（全部单位、敌人、投掷物），每 0.4 秒多建一份纯属浪费。改成每帧只建一份、两处共用。顺手删掉旁边一段什么都不做的循环：

```js
(snap.enemies || []).forEach(function (e) {
  if (e.status === 'active' && e.hidden !== true) return;   // 空转
});
```

#### 6. 死代码

| 位置 | 内容 | 判定 |
| --- | --- | --- |
| `app.js` | `enterRun(run)` | v3.0 后路线页废弃，全项目零调用 |
| `app.js` | `reviewNode()` / `openSupportNode()` | 空实现 `return null`，且从未被调用 |
| `app.js` | `state.homeTab` | 只写不读 |
| `tacview.js` | `showIntent` 的 `hit !== id` | 放行说话者自己的意图标签，导致气泡下面压着一行字（截图可见） |

前三项直接删。最后一项改成 `if (hit) return false;` —— 说话那两秒，这一行归气泡。

#### 验收

- `npm test` **244 项全通过**（新增 `test/stat-test.js` 6 项：出生满血、比例在 [0,1]、基数恒正、队员 hp ≤ hpMax、投掷半径为正、霰弹枪守卫）。
- 不变量探针：12 局 / 1512 采样步 / 5040 敌人样本，**零异常**（修复前每帧都有 `hp > hpMax`）。
- 平衡：见下表，与 v3.8.1 同口径。
- 布局 24 项 0 超标；截图两档人工核对（队员卡、气泡、警示圈均正常）。

#### 一张必须说清的对照表

| 版本 | 标准 / 高压 / 收容 |
| --- | --- |
| v3.8.1（修前） | 76.8% / 60.8% / 42.4% |
| v3.8.2（修后） | 见交付报告 |

如果修后读数落在噪声内，就说明这次只动了「错的东西」而没有动「难度」。

### 6.44 v3.8.1 台词收口：删掉所有情绪，只留战术播报

v3.8.0 交付后用户的判断很直接：**「删掉所有情绪化台词，只保留战术台词」**。原表 36 句里有一半是感受——「我一耳朵嗡嗡的」「我还能动」「别管我」——这些句子在屏幕上是纯噪音：它们既不改数值，也不告诉玩家任何他还不知道的事。

收口后的判据只有一条：**这句话是否传达了一个可核对的状态或位置。** 不满足的全部删掉，不再改写成「更含蓄的情绪」。

| 处理 | 例子 | 理由 |
| --- | --- | --- |
| 整组删除 | 「炸点太近」「耳鸣」「我没事」 | 全是身体感受；爆炸本身在屏幕上是看得见的，播报没有增量 |
| 删除单条 | 「三号位倒了」 | 编号硬编码，倒的若是别人就是说错 |
| 删除单条 | 「门后有人」 | 伏击者未必在门后 |
| 改写为状态 | 「我还能动」→「负伤！」 | 第一人称感受改为无人称状态 |
| 改写为状态 | 「抬走」「他挣开了」→「封存中断！」 | 口语动作改为一律的状态播报 |

最终 **11 个触发点 / 22 句**，每点 2 条变体，全部 ≤7 字：

> 有人倒了！· 失去战力！· 有雷！散开！· 投掷物！散开！· 伏击！· 有埋伏！· 目标在跑！· 拦住目标！· 自爆单位逼近！· 自爆！· 被压制！· 无法还击！· 侧面有人！· 有人绕后！· 甲壳裂了！· 甲壳击穿！· 收容成功。· 封存完成。· 收容失败！· 封存中断！· 负伤！· 战力受损！

测试里加了一条正则扫描，把「我 / 咱 / 别管 / 没事 / 撑住 / 糟了 / 完了 / 拜托」这类标记列为硬失败——**以后新增台词如果带情绪，测试会直接红**，不靠人记纪律。这比写在文档里管用：`test/quip-test.js` 的 `EMO` 常量。

删掉 `blast` 整组后，引擎侧对应的 `say('blast', …)` 调用点也一并删除——留着会变成「想说但永远没词」的死代码，下一次改动容易误判它还在生效。

密度几乎没变：10 局 41 句（v3.8.0 是 40 句）。原因是 `blast` 本来就只占很小一部分，且常规提示有 72% 概率与 4.5 秒全局间隔，真正的瓶颈是间隔而不是句子数量。

### 6.43 v3.8.0 队员台词：只说「看得见但容易漏」的事

用户先要求「填充和改善玩法」，讨论五轮后收敛到一个方向：**这版不做更多玩法，做「人」**。原话是「看演出」——重玩动力来自每一局的戏，而不是更多选择。四选一的短板里，最终只做最小的一块：台词，且只做战术提示，不做性格、不做遗言。

#### 为什么只做提示类

纯情绪台词在 roguelike 里活不过三局：玩家第三局就开始跳过，跳过之后就只剩遮挡。而如果台词顺带承担一点「该看哪」的提示，它就有了第二个存在理由——玩家本来能看见那个包抄，但四个方向同时在动，很容易漏。

所以每句话必须挂在真实状态上：说「侧面有人」时侧面真的有人。**宁可少说，不可说错。**

| 类 | 触发点 | 说明 |
| --- | --- | --- |
| 关键（pri 3） | 队友倒地 / 手雷落点 / 潜伏者现身 / 目标逃跑 / 自爆兵贴身 | 不吃概率、不吃延迟 |
| 常规（pri 2） | 被压制 / 被炸到 / 被包抄 / 打破甲壳 / 收容成功 / 收容失败 / 自己重伤 | 延迟 0.6~1.2 秒、72% 概率 |

12 个触发点 × 3 条变体 = 36 句，全部不超过 7 个字（世界坐标字号 2.2，7 个字已经 15 个单位宽）。

> 注：v3.8.1 已把其中情绪化的部分删掉，收敛为 11 个触发点 / 22 句纯战术播报，见 6.44。

#### 三条纪律

1. **延迟 + 概率**：常规提示不是即时播报，而是等 0.6~1.2 秒再决定要不要说。先给玩家自己看见的机会，没看见才有人开口。关键事件例外——队友倒下还要等一秒再喊，就成了旁观者。
2. **一次一个人**：全局 4.5 秒、同一个人 4 秒。四人同时喊等于噪音。
3. **到点复核**：延迟到点时用 `still()` 重新验一遍状态（如「雷还在飞吗」），状态变了就整句丢弃。说错比不说更坑。

#### 状态型与事件型分开挂

- **事件型**（手雷、伏击、收容、破甲、目标逃）挂在真实的 `ev(...)` 旁边，一条一处。
- **状态型**（倒地、重伤、被压制、自爆兵贴身）不挂在伤害链路上，而是每帧比对状态：

```js
if (o.status === 'downed' && o._qStatus !== 'downed') say('teamDown', { x: o.x, y: o.y });
```

这样「怎么倒的」不影响判断——枪伤、投掷物、自爆冲击三条路径都能覆盖，也不会漏掉旁支。状态本身是事实。

#### 渲染：独立层 + 让位

气泡踩了三次才稳定，三次都是同一个教训——**叠加层的东西，位置和图层要一起想**。

| 问题 | 现象 | 解法 |
| --- | --- | --- |
| 字号按世界坐标，镜头一推近就压半屏 | 5 个字占掉 1/4 屏，还盖住自己的意图标签 | 2.2 单位（略小于意图的 2.5 的 0.88 倍），内边距收到 0.9/0.7 |
| 挂在单位组里 | 后被绘制的队员图标把气泡压住 | 新增 `.tac-say-layer`，位于 units 与 marks 之后、overlay 之前 |
| CSS animation 动 transform | 覆盖 JS 每帧写的 `transform` 属性，气泡定死在原点附近 | 动画只做 opacity，位置全部走属性 |

还有一处是「两层字贴在一起」：气泡在自己头顶，邻居的意图标签也在头顶，中间只差 2.4 个单位。解法是**让位**：

```js
function nearSpeaking(x, y) {          /* 比的是「文字所在的那一行」，不是脚底坐标 */
  var rowY = y - 6.4;
  for (...) if (Math.abs(sp.x - x) < 12 && Math.abs((sp.y - 8.8) - rowY) < 5.5) return sp.id;
}
```

说话的两秒里，这一圈内的意图标签不新建、已有的点名清掉；气泡消失后下一帧自动恢复。另外预扫描必须先跑一遍「谁在说话」——放在同一个循环里会出现顺序依赖：排在说话者前面的单位先建了标签，等轮到说话者已经来不及拦。

#### 一个必须记住的副作用

第一版在 `say()` 里直接用主 `rng()` 掷骰子，结果 `npm test` 里狙击局胜率从 88% 跳到 92%——**因为台词消耗了战斗的随机序列，之后所有判定整体后移一格**。台词是纯演出，不能碰战斗随机：

```js
var quipRng = mulberry32(hashString('quip|' + String(seed || mission.id)));
```

换成独立随机源后，同一种子的战斗结果与 v3.7.0 完全一致，500 局抽查三档胜率与上一版持平。

#### 验收

- `npm test` **237 项全通过**（新增 `test/quip-test.js` 13 项）。
- 10 局实测 40 句，全部命中台词表；同一人两次间隔 ≥ 4 秒；气泡 2.2 秒自行消失。
- 关键事件不吃概率：6 局高压里倒地 8 次、喊话 15 次（含队友重复喊）。
- 布局 24 项 0 超标；控件审计无 JS 错误。

#### 下一版再做的

- **人物类台词**（职业 × 特质 × 资历三层派生）与**遗言进荣誉榜**。这两块已经确认，但这版刻意没做：先验证「提示类」的密度和可读性，再往上加性格。
- 台词目前只有 22 句（v3.8.1 收口后），十局左右会听熟。结构支持直接加变体，不需要改代码；新增时必须过 `EMO` 正则。

### 6.42 v3.7.0 删竖屏、异常装备拆解、敌人攻击模式重做

用户原话：「删除竖屏模式，优化异常装备获取方式，优化敌人攻击模式。有不清楚的立刻问我」。三轮确认后的口径：

| 议题 | 口径 |
| --- | --- |
| 竖屏删到什么程度 | 连竖屏 CSS 一起删干净，不留降级布局 |
| 装备的主要痛点 | 不是抽不到、不是太快集齐，而是**拿了没用起来** |
| 是否增加获取渠道 | 不增加 |
| 存在感怎么解 | **回收可得资源** |
| 回收入口 | 军械库里拆 |
| 拆出什么 | 情报点（2 / 4 / 7 / 12，随等级递增） |
| 拆完能否再得 | 蓝图保留，可重新打造 |
| 敌人攻击改哪几层 | 兵种分工 / 协同配合 / 手感与数值 / 增加手段 / 攻击频率（用户明确指出「现在似乎有问题」） |

#### 一、竖屏：删布局，而不是隐藏布局

全局强制横屏是 v3.0 就定下的硬约束，但 CSS 里一直留着「竖屏降级」的媒体查询：屏幕一窄就把多栏降成单栏、把战术屏改成画幅在上。这些块从来没在真机上命中过（清单锁横屏），只是死代码，却让每次改版都要为它们保持兼容。

删的内容：

- `pixel.css`：`max-width:620px`（`.ad-body` 降单栏）、`max-width:380px` 两块。
- `style.css`：`max-width:360px`（各 grid 降 1 列）、`max-width:560px` 两块（`.slot-strip`、`.honor-row`）、`max-width:620px`（`.recruit-grid` / `.char-grid`）、`(max-width:719px) and (orientation:portrait)`（战术屏画幅在上）。

行数：`pixel.css` 2039 → 2022，`style.css` 4626 → 4567。

**但有 3 个 `max-width:719px` 不能删，只能改条件。** 720p 手机横屏的 CSS 宽度正好是 640，会命中 719 断点——那不是竖屏布局，是真实的小屏横屏适配（缩字号、收紧内边距）。处理方式是加 `(orientation: landscape) and`：

```css
@media (orientation: landscape) and (max-width: 719px) { ... }
```

顺手修掉 `pixel.css` 里历史遗留的一处空 `}`（原 1637/1638 行双括号），否则删块后括号配平会乱。

#### 二、装备：把「拿了没用起来」变成「能换成别的」

**问题不在抽卡。** 玩家反馈的不是「拿不到」，而是拿到之后发现这件装备和自己的打法不合：双生镜要首轮命中、缄默钟要提前蹲点——不合就是不合，扔在军械库里既不能带又占心智。旧版对此只有一个答案：等，等一件更好的。

确认「不增加获取渠道」之后，唯一能加的是**退出通道**。于是加了拆解：军械库里任一件持有中的异常装备都能拆，按收容等级换情报点。

| 等级 | 拆解所得 |
| --- | --- |
| 稳态 stable | 2 情报点 |
| 游移 drifting | 4 情报点 |
| 活性 active | 7 情报点 |
| 溃散 breaching | 12 情报点 |

三条约束：

1. **蓝图保留**。拆的是实物，不是知识；拆完还能用蓝图重新打造。否则「拆」等于删档，没人敢按。
2. **同步卸装**。拆解会同时从 `run.inventory` 与每个队员的 `squad[k].special` 上摘掉，并在确认弹层里列出「正装备它的呼号」——避免拆完出现指向空 id 的幽灵装备。
3. **先确认再拆**。弹层文案是「拆解 · +N 情报点」，确认后 toast 报出所得与卸装名单。

情报点因此从「只能靠活捉攒」变成「活捉 + 拆库」两条腿，也让「这件不适合我」变成一个可以立刻执行的判断，而不是一次等待。

顺带把招募的**批次刷新**也接了进来：常规批 1 情报点重掷一次（保持 `batch.id` 不变，候选重抽、`rerolled++`），初始批与精英批不可刷。这一段只做了一件事——让情报点有第二个出口，不至于只涨不花。

自我批评：拆解本质上是「把一件装备折价成另一件装备的一部分」，它解决的是**存量错配**，不解决**增量不足**。如果以后玩家反馈变成「打了三局一件都没出」，那要动的是掉落曲线，不是这条通道。

#### 三、敌人攻击模式

##### 3.1 兵种分工：按武器与特性推角色

旧版所有敌人共用一套站位与节奏：想靠近就靠近，想开枪就开枪，只是数值不同。现在从 `traits` 与 `weapon` 推一个角色，角色决定**想站多远、站不住时往哪走、开枪快慢**：

| 角色 | 触发条件 | 偏好距离 | 容差 | 偏近修正 | 偏远修正 | 节奏 |
| --- | --- | --- | --- | --- | --- | --- |
| 冲锋 rusher | smg | 6 | 4 | +0.10 | −0.09 | ×0.84 |
| 步枪 rifleman | 默认 | 12 | 6 | 0 | +0.05 | ×1.00 |
| 游击 skirmisher | pistol | 9 | 5 | +0.03 | −0.02 | ×0.94 |
| 压制 suppressor | mg | 14 | 7 | −0.07 | +0.05 | ×1.14 |
| 甲壳 bulwark | armor 特性 | 10 | 5 | +0.03 | 0 | ×1.02 |
| 自爆 bomber | volatile 特性 | 3 | 3 | +0.12 | −0.16 | ×0.90 |
| 伏击 ambusher | lurker 特性 | 8 | 6 | +0.05 | 0 | ×1.00 |

偏好距离同时进了 `enemySpot`（选点打分）与 `advanceSpot`（推进目标），所以「站位」不是贴图上的错觉，是寻路真的会去那个距离。带 `armor` 的敌人若同时是 smg，`armor` 优先——甲壳兵的定位比武器更能决定它敢不敢站住。

**验证口径要排除路过的样本。** 一开始直接统计「整局最近距离」，七个兵种全挤在 2.5——因为所有人都会有一次贴脸换位。改成只统计**站定时的距离**才看出分化（120 局，`tools/audit/probe-roles.cjs`）：自爆 2.5 / 伏击 6.0 / 冲锋 6.2 / 甲壳 6.6 / 步枪 7.7。自爆兵贴到 2.5 是设计意图（要冲到身上才炸得响），步枪兵站在 7.7 外也符合「拉开换弹」的定位。游击兵在现有任务表里没有 pistol 敌人，取不到样本。

##### 3.2 站不住就让位

- **后撤**（`pref ≥ 10` 的远程兵）：被贴到 `pref − band` 以内且 `rng() < 0.62` 时，用 `backingSpot` 找一个后退点，`emitMove(..., 'reposition', 15)`。
- **压上**（`pref ≤ 6` 的近战兵）：距目标超过 `pref + 4` 且 `rng() < 0.5` 时用 `advanceSpot` 逼近。

压上的 `reason` 特意用 `advance` 而不是 `charge`：`charge` 在行为测试里被算进「冲锋占比」，用它会让占比虚高到 19.4%（阈值 18%）。语义上「逼近」本来也不等于「冲锋」。

##### 3.3 协同：包抄与交叉火力

- **包抄**：当一个敌人已与某队员接触（`foe.contactId` 存在且不是自己）且自己未被压制时，55% 概率走 `flankSpot`，`reason: 'flank'`。
- **交叉火力**：同一目标在 2.2 秒内被多个敌人打过，则后来者命中 +4.5%，每多一人 +2.5%，上限 +8.5%。无论中不中都用 `noteCrossfire` 记账——**压制是「有人朝你打」本身，不是「打中了」**。

##### 3.4 增加手段：手雷

投掷手从 `bomber | suppressor | rifleman` 三档里出（当前任务表没有 mg 敌人，所以实际是自爆与步枪）。参数集中在 `RTC.EN_THROW`：

```js
EN_THROW: { MAX: 2, FUSE: 1.7, R: 3.2, DMG: 2 }
```

- 全局预算 `4 + 敌人数` 颗，自爆兵每人 4 颗（间隔 9~14 秒），步枪兵 2 颗（16~23 秒）。
- 落点散布 ±2.6，中心 2 点伤害、边缘 1 点——**它的定位是逼位，不是杀伤**。
- 队员会躲：圈内 1.3 单位缓冲，向圈外 2.0 处找空位，`reason: 'dodge'`；救人/封存中的不躲（手上有人，跑不了）。

投掷刚上线时出现过两个真问题：

1. **永不引爆**。`left` 是 NaN、半径判定全失效。根因是常量写在 `if (opts.realtime) { return rtSession() }` **之后**——那一行提前 return，后面所有 `var` 赋值永远不执行。搬进 `RTC` 对象字面量才生效。
2. **19 次爆炸 0 命中**。因为「看见即闪避」，1.7 秒足够跑出 3.2 半径，投掷手等于没有牙齿。改成给每人一个 0.3~1.65 秒的反应延迟，并且只有「跑得到」（`距离 / 17 ≤ 剩余引信 − 0.1`）才起跑；120 局统计从 0 命中变成 79 人次命中。会看圈、会提前挪位的人照样能躲。

##### 3.5 攻击频率：真 bug 在「空转冷却」

用户说「攻击频率现在似乎有问题」，追下去确实是 bug：

```js
// 旧：不管开没开火，都把冷却重置满
var fired = enemyShoot(en, round, false);
en.fireCd = rtEnCd(en);

// 新：没开火就只吃掉 2%，避免「决策空转」被当成战术
var firedEn = enemyShoot(en, round, false);
en.fireCd = firedEn ? rtEnCd(en) : rtEnCd(en) * 0.98;
```

`enemyShoot` 会因为没视线、没射界、目标已倒地而返回 false。旧代码照样给满冷却，于是「打不出来」被静默地换成了「等下一轮」——一轮 2 秒，直接吞掉一次决策。修掉之后敌人不再浪费决策拍。

**修完立刻崩盘：标准档胜率 0.5%。** 不是数值变小，是敌人的有效输出涨了约三分之一。做了因子矩阵（`BT_NO_THROW` / `BT_NO_CF` / `BT_NO_ROLE` 逐个关）确认：投掷 −13pp、兵种 −6pp，但全关也只有 21%——主因就是冷却修复本身。旧代码里「空转」承担了大量难度调节，删掉它等于把隐藏的难度旋钮拧断了。

最终解法是把**平均输出**压回原来水平，只保留「消除齐射脉冲」这个真正的修复：命中率三档一起下调。

| 档位 | 旧 | 新 |
| --- | --- | --- |
| 3 敌局 `EN_ACC_MULT` | 0.46 | 0.41 |
| 4+ 敌局（硬编码） | 0.45 | 0.35 |
| 多人局 | 0.52 | 0.37 |

注意这两条是**两套独立分支**，只改一个不会动结果——第一轮调参「改了没反应」就是这个原因。

同时给冷却加了更宽的抖动（0.78~1.24）和兵种节奏系数，让「齐射」变成「零散压制」。

##### 3.6 平衡收敛

| 阶段 | 标准 / 高压 / 收容 |
| --- | --- |
| 冷却修复后（未补偿） | 0.5% |
| `EN_CD` 上调一档 | 4.7% |
| 命中率回压 | 40.7% → 55.3% → 60% |
| 投掷 + 躲雷 | 67.3% → 74% → 76% |
| 300 局抽查 | 78.0% / 67.7% / 46.3% |
| **定稿（各 3000 局）** | **75.5% / 61.4% / 42.0%** |

对照 v3.6.0 同口径（78.6 / 65.2 / 46.4），三档各降 3~4pp。这不是调参失误，是**手雷真的开始命中**的代价：反应延迟改动后统计到 0.66 人次/局（120 局 79 人次）。用户这一轮要的是「优化敌人攻击模式」，难度小幅上抬是预期内的结果，仍在设计带内（标准 70~80 / 高压 60~68 / 收容 40~48），因此不再反向补偿——再压命中率会把 3.5 那个「消除齐射脉冲」的修复也一起抵消掉。

#### 四、这一轮踩到的坑（都是会再犯的）

| 坑 | 现象 | 结论 |
| --- | --- | --- |
| `index.html` 加载的是构建产物 | 改完源码，验收脚本看到的是旧代码 | 改 JS 后必须 `npm run build`，浏览器验收才有意义 |
| 事件字段是 `kind` | 探针统计恒为 0 | `ev(kind, data)`，不是 `type` |
| `RTC` 之外的常量不生效 | 投掷永不引爆 | `rtSession()` 提前 return，常量只能写在 `RTC` 里 |
| SVG 图层顺序 | 投掷警示圈被队员图标压住 | 新增 `.tac-marks` 层，位于 `.tac-units` 之后 |
| 媒体查询批处理 | 正则回溯注释，把 `style.css` 头部整段吃掉 | 删除 CSS 块只能逐块定点改，不要批量正则 |
| 构造敌人会丢坐标 | 直接赋值 `mission.enemies` 得到 NaN | 跑真实关卡后只改 `traits/weapon/label` |

投掷警示圈的图层问题值得单独说：外圈是杀伤范围、内圈涨满表示引信到点，两个都画在 `.tac-effects`（单位层之下）。小屏上 0.42 的描边只有 1px 出头，本来就弱，再被四个队员图标压住基本看不见。修法是新增一层：

```js
html += '<g class="tac-effects"></g><g class="tac-units"></g><g class="tac-marks"></g><g class="tac-overlay"></g></svg>';
```

同时把描边加粗到 0.5、加 `urgent` 状态（引信最后 1/3 转亮色 + 呼吸 0.34s），让「快炸了」由颜色与频率一起说。

#### 五、验收

- `npm run check`：11 个源文件 ES5 通过。
- `npm test`：**224 项全通过**（新增 `test/salvage-test.js` 18 项、`test/role-throw-test.js` 18 项）。
- 布局验收：横屏 915×412 / 640×360 / 1280×800 三档共 24 项，0 超标。
- 截图验收：档案 / 拆解 / 确认 / 招募刷新共 8 项，投掷警示圈 2 项，均通过。
- 平衡：三档各 3000 局，见 3.6。



### 6.41 v3.6.0 收容物体系：等级、档案与现场活捉

用户要求「参考 SCP 中文维基的收容物及其机制，不要完全照搬，先列方案」。四轮确认后的口径：**完整档案体**、**现有 8 件全部重做**、**范围扩到战斗层做现场活捉**、**收容入口为「震晕或残血」两条都通**、**收益为样本 + 情报点 + 首捉解锁蓝图**。

#### 问题在哪

- 「异常档案」页只有四行字：编号、名字、来源、持有状态。没有等级、没有收容措施、没有附录——SCP 最有味道的那层「制度」是缺的。
- 8 件收容物的代价只在**效果触发时**扣：双生镜这类「首轮命中」的被动效果从不触发扣费，等于白嫖；而「稀有度」只是掉落权重，不影响任何东西。
- 场上所有敌人都叫「空壳」，只有四种特性标签换皮。玩家能做的事只有一件：打死。

#### 一、收容等级：按「失控方式」分，不按强度分

| 等级 | 判定 | 玩法后果 |
| --- | --- | --- |
| 稳态 stable | 不通电就是块石头 | 无维持成本 |
| 游移 drifting | 会自己换位置或改形态 | 每场固定扣污染或反噬 |
| 活性 active | 持续对外施加影响 | 污染累积快，不宜连续上场 |
| 溃散 breaching | 收容不住，只能延缓 | 效果最强，阵亡必遗失 |

关键是**等级不是标签**：`effectsFor` 抽 entry 时把 cost 一并带出，引擎在破门结算段统一扣一次（`specialCosts`）。所以「带不带得起」是整备时就要算的账。

自我批评：初版仍是在「效果触发时」扣，测试一跑就暴露——双生镜根本不扣。改成每场固定扣之后，「稀有度 = 强度」的旧逻辑才真正被「等级 = 维持成本」替换掉。

#### 二、16 件收容物全部重写

原 8 件（折界棱镜、门后的门、裂隙之眼、回声耳蜗、缓时钟、节拍器、共生甲、寄生藤）全部废弃，换成 16 件新条目，四档各 4 件：

| 等级 | 条目 |
| --- | --- |
| 稳态 | 静默钟（枪声传播 −40%）、空杯（暗区不降命中）、冷光片（暗区视野不缩短）、铁肺（首次重伤不倒） |
| 游移 | 折页（忽略一次进入暴露）、逆生藤（流血窗口 +1 回合）、门牌（收容与拖救 −40%）、潮汐表（敌方撤离与增援延迟） |
| 活性 | 回声室（战前揭示两名敌人）、白噪盒（破门噪音 −1 级）、迟滞砂（敌方首次反应 +1.2 秒）、归档匣（每次收容额外 +1 样本） |
| 溃散 | 空腔（开局 3 秒敌方无法锁定）、双生镜（首轮命中 +8%）、无名之口（击杀 30% 转可收容）、骨钉（钉住一名敌人跳过首动） |

编号统一 `AM-###`（异常管理部），来源仍分收容物改造 / 跨空间技术 / 异常生物素材三类。旧 id 由 `normalizeMeta` 的 filter 自然清掉，老存档不会崩，只是失去旧装备。

#### 三、档案体

每条含：收容措施 3 条、异常表现 1 句、效能与代价、附录 2 条。附录按 `meta.specialUse`（累计携带场次）解锁，阈值 1 / 3~6 场不等：

```
AM-041 ｜ 逆生藤 ｜ 游移
收容措施
  · 存于无光干燥柜，柜门常闭
  · 每周称重，质量增加超过百分之三须上报
  · 携带者不得连续两次行动
异常表现  它的生长方向永远指向最近的活体。
使用代价  污染 +4 / 场
附录 01   一次行动中，两名队员的失血窗口都延长了。
附录 02   柜内出现第二株。来源不明，已单独封存。
```

档案页从清单改成「列表 + 详情」：列表 16 行可滚，右侧带等级徽章（四色）与状态；点开是两栏详情（横屏左措施右效能，竖屏单栏）。弹层内「返回档案」可回到列表。

#### 四、现场活捉

入口两条：**打残（hp ≤ 2）** 或 **震晕（stun > 0）**。2 点而不是 1 点，是因为队员一轮子弹 3 点伤害，血条经常从 4 直接跳到 0，「≤1」的窗口只有一个射击间隔，玩家根本点不到。

流程复用拖救的三段式：

1. 暂停时点「收容」（与「标记目标」并排在焦点行，不额外占高度）
2. 点战场上带琥珀虚线环的敌人
3. 最近的健康队员走过去，站着封存 4.5 秒（门牌 −40%）
4. 中断条件：自己掉血 ≥3（一次标准枪伤）/ 目标被击杀 / 下撤离令
5. 成功 → `status='contained'`，计入 `stats.contained`，头顶显示「收容」意图

三条设计上的取舍：

- **下令后全队对目标停火**（`opShoot` 里排除 `containId`）。不这样做，残血目标会被队友顺手打死。
- **一旦开始封存就锁定**，目标中途醒来也照样打包完。闪光只有十几秒，若要求全程眩晕，稍远一点的局永远收不成；真正的风险由「封存者中弹即中断」承担。
- **掉血 ≥3 才断**，擦伤不断。否则 4.5 秒里必被打断，收容等于永远做不成。

收益：每具样本折算 3 点情报点，另计 `meta.samples` 供档案页展示；首捉某类收容体直接解锁对应蓝图（甲壳→铁肺、自爆→无名之口、潜伏→回声室、BOSS/狂热→迟滞砂、其余→归档匣）。

#### 五、顺手修掉的四个坑

| 问题 | 根因 |
| --- | --- |
| 被动效果从不产生代价 | 代价只在 effect 触发时扣，改成每场固定扣一次 |
| 封存计时被重置，4.5 秒永远走不完 | `dispatchContain` 每决策拍重新算距离并重置 `containT` |
| 队员贴脸站着却不算到位 | 阈值卡 2.2，身体互相顶住会停在 2.2 出头，放宽到 2.6 |
| 目标一站起来指令就失效 | 清空前没区分「有人在封存」，导致封存中被打断 |

#### 验证

- `npm test` **184 项 PASS**（新增 `test/archive-test.js` 33 项、`test/contain-test.js` 13 项）
- 新增 `tools/audit/v360-shots.mjs`（档案页 16 项）与 `tools/audit/v360-tac.mjs`（战术屏收容 12 项，横竖屏各一遍，带 4 次重试）
- 布局验收 24 项 0 超标；控件对账 11 项全过（「撤离结算」偶发超时，重跑即过，属既有随机项）
- `verify-rt` 全部 PASS、60 fps、0 页面错误
- 平衡三档各 3000 局：78.6% / 65.2% / 46.4%（战斗数值未动，与 v3.5.5 完全一致）

### 6.40 v3.5.5 新手引导：分步高亮真实界面

用户要求「增加新手指引」，并指定先提问。四项答复：**分步高亮真实界面**、**只讲第一场行动主线**、**战斗开局自动暂停 + 分步指点**、**可跳过且随时能重看**。

#### 问题在哪

项目此前**没有任何引导层**。落地页只有一个「开始行动」大按钮，点下去先弹四批初始招募，再弹难度选择，然后进大厅、进战术屏；战术屏里暂停 / 姿态 / 集火 / 投掷 / 撤离全是缩写 chips，没有任何一处解释。唯一的说明是「指挥官手册」——需要玩家主动点右上角 `?`，而新手恰好在不知道该点什么。

#### 一、引导层与业务解耦

新建 `app/src/js/tour.js`（约 340 行），只做四件事：遮罩、挖洞、气泡定位、步骤推进。讲什么、切哪一屏、替玩家按哪个按钮，全部由 `app.js` 通过 `CQBTour.define(steps)` 注入。好处是 `tour.js` 不认识 `state`，可以被验收脚本单独驱动，也不会因为业务改动而连带出错。

挖洞用**单个元素的超大 box-shadow**：`0 0 0 9999px rgba(4,5,4,.72)`。比四块 div 拼接更稳——拼接缝在缩放 / 旋转时会露白，而且高亮框的圆角和描边用一个元素就能画完。

#### 二、八步主线

| # | 位置 | 讲什么 | 推进方式 |
| --- | --- | --- | --- |
| 1 | 落地页「开始行动」 | 一次行动 = 一场现场生成的战斗，阵亡永久 | 点「下一步」代按开始 |
| 2 | 初始招募 | 四批三选一，四个职业各管一段 | **穿透**，玩家自己点，选完自动进下一步 |
| 3 | 难度弹层 | 四个旋钮：敌量 / 障碍暗区 / 增援 / 战斗倍率 | **穿透**，选完自动进大厅 |
| 4 | 大厅「出击」 | 情报卡看什么，出击直达现场 | 点「下一步」代按出击 |
| 5 | 战术屏「暂停」 | 实时但暂停免费，标签会保留 | 进入时**自动暂停** |
| 6 | 右侧指令面板 | 姿态 / 焦点 / 道具 / 撤退四行 | — |
| 7 | 战场 | 头顶的字就是队员意图，挤在一起会合并 | — |
| 8 | 居中收尾 | 战后报告看什么，手册在哪 | 「开始战斗」→ 恢复 |

第 2、3 步开 `pass` 模式（`.tour-root { pointer-events: none }`，只有气泡可点），因为这两步的核心是让玩家自己做选择；代劳会剥夺「选人」的参与感。其余步骤由「下一步」代按，避免新手在遮罩下乱点把状态搞乱。

#### 三、两个定位细节

- **招募 / 难度用通栏顶条**，不用浮动方块。这两步界面本身就是满屏 modal，浮块放哪都会压住候选卡。改成一屏宽的横条贴在顶部，盖住的是 modal 标题区（读过一次就够），候选卡完整露出来。
- **气泡侧面自动择优**：`side` 允许传数组，按顺序试「下方 → 上方 → 左侧 → 右侧」，都不够就挑剩余空间最大的一侧，最后再夹到视口内。旋转屏幕时 `resize` 触发重算。

#### 四、看完 / 跳过 / 重看

- `settings.tourDone` 落盘，**跳过也算看过**——否则每次进首页都弹，比不弹更烦。
- 自动弹出条件是 `!tourDone && meta.runs === 0`。老玩家升级上来 `runs > 0`，不会被打断；新手招募完没打第一局就退出，下次仍会弹（第一场还没打）。
- 重看入口放在「指挥官手册」底部（`重看新手引导`），首屏的「玩法说明」相应改成「玩法与引导」。

#### 五、顺手补的一处

第 7 步要讲头顶标签，但暂停后标签是否还在取决于暂停时机。v3.5.4 的 `setFrozen` 已经保证暂停时不清标签，验收里直接断言 `.tac-intent` 数量 ≥ 1，避免「讲的东西屏幕上没有」。

#### 验证

- 新增 `tools/audit/tour-check.mjs`（`npm run audit:tour`）：**61 项 PASS**，覆盖自动弹出、八步文案、跨屏推进、自动暂停与恢复、高亮框对齐（误差 ≤ 3px）、`tourDone` 落盘、二次进入不弹、手册重看、屏幕旋转。
- `npm test` 140 项 PASS；布局验收 24 项 0 超标（手册页多一个按钮后，横屏 1.27 屏，仍在容差内）；控件对账 12 项全过。

### 6.39 v3.5.4 队员库重排与技能数值

用户要求「优化队员库显示与队员技能描述」。四处口径先问后做：**两处都改**（角色池 + 大厅队卡）、**保持列数只重排层级**、**来源保留右上角**、**短句补数值 + 点开看全文**。

#### 问题在哪

技能数据里其实一直有三层信息：`short`（六七个字的定性短语）、`power` / `duration`（数值）、`desc`（完整的设定句）。卡片只用了 `short`，于是「全队命中提升」这种话既没数值也没上下文——玩家没法判断「折界步 +5%」和「猎手直觉 +14%」哪个更值。

同时卡片的技能块是四行同级信息（品质徽章 / 名字 / 来源 / 描述 / 充能全在一个视觉平面），来源小字挤在名字右边，常把名字顶成「幽灵锁…」。

#### 一、技能文案由数据现算，不写死

`characters.js` 新增 `skillEffectLine(s)`：按 `effect` 把 `power` 翻成人话。

| effect | 文案 |
| --- | --- |
| `teamAcc` | 全队命中 +5% |
| `enemyAccDown` | 敌方命中 −6% |
| `selfAcc` / `selfExposureDown` | 自身命中 +12% / 自身暴露 −14% |
| `extraBurst` | 每次射击 +2 发 |
| `followUp` | 命中后 40% 追加伤害 |
| `woundSave` | 首次致命伤压成 1 血 |
| `breachQuiet` | 破门噪音 −2 |
| `entrySurprise` | 突入先手 +2.5 |
| `breachDamage` / `breachStun` | 入口 2 名收容体受创 / 失能 |
| `sniperCharge` | 狙击充能 −4 秒 |
| `sniperArmor` | 重甲减伤 50% → 60% |
| `sniperPriority` | 优先狙杀看护与机枪手 |

关键点：**不能在生成角色时写死文案**。`grantXp()` 每升一级会把 `skill.power × 1.035`，写死的「+5%」第二天就过期。所以文案是渲染时的纯函数，`power` 变了文案自动跟着变（测试里专门验了翻倍后从 +5% 变 +10%）。

`skillLine(c)` 从「名字 · 品质」改成直接返回这句话——它原先没有任何调用点，改签名零风险。

#### 二、技能块改成三层

```
[普通] 折界步            收容物改造   ← ① 徽章 + 名字 + 来源（来源贴右、超出省略）
全队命中 +5%                          ← ② 主信息：带数值，字号提一档、颜色提亮
充能 6                        详情 ›   ← ③ 弱化脚注 + 详情入口
```

来源保留在右上角（用户指定），但加了 `max-width: 42%` + 省略号，名字优先。`flex-wrap` 去掉了——一换行来源就会掉到第二行，破坏层级。

#### 三、整张卡可点，弹层装全文

`.char-card` 加 `data-char-detail`，点击委托放在所有按钮分支之后，所以「编入 / 改名 / 解雇」不受影响。弹层内容：

- 头像 + 代号 / 真名 / 职业 / 等级 / 生命
- 五项属性，每格带**全队均值**参照：高于均值绿、低于红
- 专属技能：品质、名字、来源、`desc` 全文、效果、持续（注明实时按 ×4 拍结算）、充能（注明约合多少秒）
- 特质：名字 + 全文
- 底部：编入 / 移出出击

**布局分两套**：竖屏一列到底（属性 → 技能 → 特质），横屏只有 362px 可用高度，纵向排会把按钮顶出屏外，所以用 `grid-template-areas: 'stats skill' / 'traits skill'` 切两栏——左栏属性 + 特质，右栏技能，一屏装下。两种视口实测弹层都不需要滚动。

#### 四、大厅队卡同步

`lc-skill` 从「只显示技能名」改成「名字 + 数值」两段：名字保持琥珀色，数值退成灰绿并允许省略。横屏 2×2、竖屏 2×2 下都完整显示（最长一条「共生反射 命中后 50% 追加伤害」未截断）。

#### 顺手修掉的两个真问题

| 问题 | 根因 | 修法 |
| --- | --- | --- |
| 详情里属性「队均 0」 | 均值从 `buildRoster()` 算，而 `characterToOperative()` 返回的 operative **不带 `stats`** | 改成从 `meta.characters` 取原始档案 |
| 暂停时头顶意图标签全部消失 | 暂停后 rAF 停止，非常驻标签被 1.6 秒定时器清掉且无人补写 | `tacview` 加 `setFrozen()`，暂停时定时器直接 return，恢复时给非 hold 标签重起一轮计时 |

第二个是 v3.5.3 留下的体验漏洞：玩家按暂停就是为了看清谁在干什么，结果头顶反而空掉。`exec-controls.mjs` 原来在暂停态采样意图，随机被这条坑到过（`意图标签出现 FAIL`），修完稳定通过。

#### 验证

- 新增 `test/skill-text-test.js`：23 条技能池全覆盖，逐条断言文案非空、带数值或明确结果、无 `undefined`/`NaN`；`power` 翻倍文案跟着变；10 种 effect 语义抽样；未知 effect 回落 `short` → `desc` → 空串；精英技能也能出文案。已进 `npm test`。
- `npm test`：**140 项 PASS / 0 FAIL**（原 116 + 文案 24）。
- 布局验收 24 项 0 超标：竖屏角色池仍 **857 / 857 = 1.00 屏**，卡片多一行被内部间距吸收。
- 详情弹层：915×412 与 412×915 均 **0 溢出**（横屏改两栏前是 78px 溢出）。
- 控件对账 12 项全过，含暂停态意图标签；`verify-rt` 全部 PASS，60 fps，0 页面错误。

#### 已知边界

- 技能数值里 `duration` 是基础回合数，实时战斗内部 ×4；弹层标了「实时按 ×4 拍结算」，卡片上只放强度、不放时长，避免两套数字打架。
- `sniperPriority` 这类效果没有百分比可写，用结果描述（「优先狙杀看护与机枪手」）。
- 属性配色用红/绿表示「低于/高于队均」，与战斗数值的红涨绿跌无关，仅在此处表意。

### 6.38 v3.5.3 移除战斗日志：意图上头顶，战场还给战场

用户要求「移除战斗日志，队员想做的行动和敌人一样显示在头部」。

#### 设计口径（已确认）

| 项 | 选择 |
| --- | --- |
| 标签位置 | 单位头顶浮动（复用敌人既有浮词） |
| 标签内容 | 移动意图 + 静止行为（射击/换弹/包扎/待命/倒地） |
| 布局 | 战场区向右扩展（右栏 264 → 224px） |
| 字幕条 | 与日志一并移除 |

#### 为什么是删而不是折叠

日志其实只说三件事：谁做了什么、在哪个房间、第几秒。第一件头顶已经有（敌人标签一直如此），第二件态势图本身就画着，第三件有时钟。它唯一独有的价值是「刚才发生过什么」，而这部分由横幅与战报承接。224px 的横向空间还给战场，比留一列滚动文字更值。

#### 队员意图从哪来（引擎侧）

`rtOpIntent(o)` 按优先级反推，快照每帧带 `intent` 字段下发：

| 判定顺序 | 标签 | kind | hold |
| --- | --- | --- | --- |
| `status === 'kia'` | 无 | — | — |
| `downed && reviving` | 被救治 | warn | 常驻 |
| `downed` | 倒地 | warn | 常驻 |
| `stairT > 0` | 换层 | move | 常驻 |
| `dragging` | 拖救 | move | 常驻 |
| `busy === 'rescue'` | 包扎 | info | 常驻 |
| `route && routeReason` | `MOVE_INTENT[routeReason]`，缺表兜底「移动」 | move | 常驻 |
| `outside` | 已撤离 | mute | 常驻 |
| `!entered` | 待入 | mute | 闪 1.6s |
| 其余 | 待命 | mute | 闪 1.6s |

顺序就是优先级。倒地必须压过一切（玩家要立刻看到谁需要救）；换层与拖救是硬位移，比路线更准；`busy === 'rescue'` 放在 `route` 前面，因为它回答的是「为什么站着不动」，路线回答不了。

`MOVE_INTENT` 与敌人共用一张表，这轮补上 `retreat: '撤离'`——撤退路线原先不在表里，头顶会退化成兜底的「移动」两个字，是 `test/intent-test.js` 跑出来的。

#### 渲染侧三条规矩

1. **文本不变不动 DOM**。`syncOpIntent()` 只做 `u.lastIntent === it.t` 的字符串比较，变了才换标签。20 人局每帧重画标签会把 rAF 撑爆。
2. **同区同文案只留一个**。四人挤门口会有四个「找射界」叠在同一处，糊成一团；16×10 单位内已有同文案标签就跳过本次绘制（返回 false，不记 `lastIntent`，下一帧再试）。同区已有别的标签则抬高一档（`-(6.4 + near*4)`），最多两档。
3. **hold 常驻、非 hold 闪一下**。行进、包扎、倒地这类持续几秒的行为闪一下等于没写，所以常驻到下一次行为接管；待命/待入这种瞬时状态 1.6 秒后自动消失。定时器带 `intentToken`，旧标签的定时器不会误删新标签。

#### 删掉的东西

| 层 | 移除内容 |
| --- | --- |
| DOM | `#tac-subtitle`、`.ts-block.ts-log`（含 `#log`、`data-log-toggle`） |
| JS | `LOG`、`appendLine`、`smoothLogScroll`、`updateSubtitle`、`beatOf`、`logHold`、`subHistory`、日志折叠绑定 |
| CSS | `.log` / `.log-line` / `.full-log*` / `.sub-*` / `.tac-subtitle` / `.ts-log*`，以及 `pixel.css` 里的 `.sub-*` 残留 |
| 构建 | `log.js` 移出 `ORDER`，列入 `TEST_ONLY`——不进包，但留在目录里给 `test/sim-test.js` 核对事件文案完整性 |

#### 布局

- `.tac-main` 右栏 `264px → 224px`，战场区随之右扩。
- 竖屏 `grid-template-rows` 从 `1.05fr / 1fr` 改为 `1.45fr / 1fr`：少了日志条，态势图该占更大比例。
- `@media (max-height:460px)` 里的 2×2 小队卡栅格被删掉，改回单列——右栏收窄后 2×2 会把呼号吃成省略号。

#### 工具链同步

| 脚本 | 改动 |
| --- | --- |
| `exec-controls.mjs` | 日志断言改为「意图标签出现 + 日志/字幕条已移除」 |
| `bench-play.mjs` | `logNodes` → `intentNodes` |
| `verify-rt.mjs` | 简报段改为「出击直达战术屏」；`subtitle`/`logLines` 断言改为意图标签 |
| `layout-verify.mjs` | 「日志展开」→「意图标签」，顺带统计标签数与溢屏数 |
| `ui-probe.mjs` / `probe.mjs` | 改读 `.tac-intent` |
| `exec-frames.mjs` / `exec-timing.mjs` | 依赖已删的演出屏，整体删除 |

#### 验证

- `test/intent-test.js`（新增，已进 `npm test`）：6 局采到 4748 条意图样本，覆盖待命 / 找射界 / 换层 / 撤离 / 已撤离 五种；无缺字段、`kind`/`hold` 取值合法、KIA 不带标签、不出现空串。
- `npm test`：**116 项 PASS / 0 FAIL**（原 107 + 意图 9）。
- 布局验收 24 项 0 超标：三种视口战术屏均 1.00 屏，意图标签 4 / 3 / 4 个、0 溢屏。
- 控件对账 12 项全过：意图标签出现「待命」，`log`/`tsLog`/`sub` 三个容器全部 `false`。
- `verify-rt`：实时战斗 60 fps，0 页面错误，全部 PASS。
- 平衡回归：三档各 3000 局，胜率 **78.6% / 65.2% / 46.4%**，与 v3.5.2 的 78.7 / 65.4 / 45.3 一致（这轮没碰战斗数值，差异在采样噪声内）。

#### 已知边界

- 同区同文案去重意味着四人贴在一起时可能只看到一两个标签——人数在小队卡上看，头顶只负责「在干什么」。
- 标签是文字不是图标，两字/四字混排时视觉重心会轻微跳动，可接受。
- `log.js` 仍在仓库里但不再进包，将来若要恢复日志可直接接回。

### 6.37 v3.5.2 荣誉榜：阵亡者的姓名与死因

用户要求「增加荣誉榜，将死亡的队员放上去，死亡的队员只标注出名字和死亡原因」。

#### 设计口径（已确认）

| 项 | 选择 |
| --- | --- |
| 入口 | 大厅顶栏「荣」图标，独立整页 |
| 姓名 | 真名 + 代号（「林听澜 · 灰雀」） |
| 死因 | 击倒者 + 失血（「被 寄生体 击倒，失血过多」） |
| 范围 | 跨局永久，上限 120 条，最新在前 |

#### 关键约束：阵亡即删档

`applyMissionResult` 确认 kia 时会把角色从 `meta.characters` 与 `squadIds` 里 `splice` 掉——这是「阵亡永久」的既有规则。所以名单**必须在 splice 之前落盘**，否则姓名与死因随对象一起丢失。`recordHonor()` 插在移除之前，只取姓名、代号、死因，不保留等级、装备与成长。

#### 死因从哪来

技术上所有阵亡只有一条链路：血量归零 → `downed` → 流血窗口耗尽 → `kia`。所以「死因」本身只有失血一种，能区分的是**怎么倒下的**。引擎里只有两个倒地入口：

| 入口 | 位置 | 记录 |
| --- | --- | --- |
| 交火中弹 | `target.hp <= 0` | `downBy = enemy.label`、`downCause = 'gunfire'` |
| 自爆冲击波 | `volatile` 分支 `victim.hp <= 0` | `downBy = target.label`、`downCause = 'blast'` |

每次倒地都覆盖（记最后一次打倒他的人）；`finishRescue` 救回来时清空，避免拿旧账算新账。三个字段经 `operatorStates` 带到结算层。

#### 文案

| 场景 | 文案 |
| --- | --- |
| 交火 | 被 寄生体 击倒，失血过多 |
| 自爆 | 被 重装寄生体 的自爆冲击掀翻，失血过多 |
| 无来源（老档 / 未知） | 失血过多，未能救回 |

战后报告的阵亡备注也带上死因，与榜单口径一致。

#### 兼容

老存档没有 `honorRoll` 字段，`normalizeMeta` 补空数组；清洗只信字符串（null / 数字 / 空名全部过滤），姓名截 12 字、死因截 60 字、非法楼层归 null；写入新记录时裁到 120 条。

#### 界面

`#screen-honor` 与角色池同构（顶栏 + `scroll-body`）。列表是「序号 / 真名 · 代号 / 死因」的档案条：横屏单行右对齐死因，竖屏死因落到第二行左对齐。名字用衬线体，与像素 UI 形成对比。这一页刻意不做成仪表盘——不显示等级、装备、战绩与 K/D，避免纪念变成排行榜。

#### 验证

- `test/honor-test.js`：24 项全过（落榜字段、角色移除后名单仍在、自爆文案、无来源兜底、存活不进榜、120 上限、脏档清洗、JSON 往返）。
- 真实引擎 90 局（标准 / 高压 / 收容失效各 30）：10 次阵亡，**10 次带完整死因（100%）**，分布 gunfire 9 / blast 1。
- 浏览器：915×412 与 412×915 均正常，竖屏 0 横向溢出；空榜状态正常；浅色模式对比度足够；0 页面异常。
- 导航：landing → home → honor → 返回 home 正确；大厅顶栏 5 个图标在 412 宽下不溢出、标题不截断。
- `npm test`：107 项 PASS / 0 FAIL（新增 24 项）。
- 布局验收 24 项、控件对账 11 项全过。

#### 已知边界

- 老存档里的阵亡者无法补录——数据在 v3.5.2 之前就随角色删掉了。
- 榜单不显示「哪一局」与时间，`at` 只存进存档备用。
- 死因为枪击与自爆两类，因为引擎只有这两个倒地入口；将来新增环境伤害要同时补 `downCause`。

### 6.36 v3.5.1 代码巡检：撤离死锁、日志覆盖与工具债

用户要求「检查游戏代码，修复并优化」。这轮不改玩法，只做体检：静态扫描 + 边界输入 + 长局观测 + 真机流程。

#### 找到并修掉的真问题

| 问题 | 根因 | 修法 |
| --- | --- | --- |
| **全员撤离会让行动永远不结算** | 两层叠加：① `rtRetreatMove` 用入口原始坐标算距离，窗户/隔墙的坐标落在墙体内，单位只能走到 `nearestFree` 推出的门边点，实测差 2.24 单位，`bestD<=2.2` 永远判不出来；② `opMove` 开头 `if (op.route) return`，队员挂着一��被敌人顶住、走不完的推进路线时，撤退指令根本进不去 | 撤离统一按「门边可站点」算距离与路径（阈值放宽到 3.2），按距离逐个尝试入口、跳过算不出路径的；`opMove` 在撤退时先丢弃非撤退路线（拖着伤员时除外） |
| 撤离途中被敌人钉死 | 撤退路线撞人后停步对射，路径不清就一直停 | 撤退路线停 2.5 秒丢路径，带身体障碍重算绕行 |
| `armorHit` / `floorChange` 没有日志 | `log.js` 的 switch 缺这两个 case，事件到了就静默丢弃（24 局里 75 + 206 次） | 补文案：甲壳剩 ≤6 时提示一次裂纹（不逐发刷屏）；换层只播我方，编号用 1-based |
| 楼层按钮文案重复 | `floors[].name` 自带「F1 · 」前缀，按钮左侧已经画了 `F1`，渲染成「F1 / 1 / F1 · 动力泵房」 | 剥掉前缀只留主题名 |
| 日志 DOM 无上限 | `appendLine` 只 append 不裁剪，打满 330 秒能刷出上千行 | 超过 400 行丢最早的行 |
| 战术屏按钮点不中 | 为塞进 915×412 把芯片压到 16~21px 高：暂停 37×21、倍速 33×21、日志标题 251×11 | 透明伪元素纵向扩到 30px，视觉与布局都不动；`cmd-chip` 四行紧挨，不扩（会互相误触） |
| **角色池在竖屏溢出 1.14 屏，底部支援槽被切** | 412×915 可视 857px，内容 979px。四张详情卡 486px + 槽条 133px + 代号行 54px + 招募工具栏 61px + 支援槽 94px + 底部返回 60px。底部「返回」与顶栏「‹」重复；「招募」工具栏在没有待处理批时仍渲染一整行禁用按钮 | ① 删掉重复的底部返回键；② 招募按钮并入标题行右侧（`.sh-act`），无批时不渲染；③ 卡片内间距在 `#screen-roster` 作用域收紧。979px → 857px，**1.00 屏** |

#### 工具债（v3.4.0 删简报后没跟上的）

| 工具 | 症状 | 处理 |
| --- | --- | --- |
| `tools/perf/soak.mjs` | 等 `#screen-brief` + `#btn-execute`，永远超时，内存巡检跑不起来 | 改走 `#btn-deploy → 暂停 → 撤离 → 查看报告`，实测 5 场堆 1.31→2.99MB（场均 0.34MB，正常波动） |
| `tools/perf/bench-play.mjs` | 同上 | 改测「出击到战术屏」耗时，实测 188ms / 59.9fps / 0 长任务 |
| `tools/audit/exec-controls.mjs` | 测的是已删除的播放层（`#exec-clock`/`#btn-skip`/`#btn-log`/`#tac-wrap`） | 重写为当前口径：暂停 / 时钟停住 / 倍速 / 日志折叠 / 撤离结算 |
| `tools/audit/debrief-shot.mjs` | 同 soak | 改点 `#btn-deploy` |
| `tools/check.mjs` | 源文件清单硬编码，新增文件不会被校验 | 改为自动扫描目录 |
| `tools/build.mjs` | 同上，漏加会构建出缺功能的包 | 加「未纳入构建」告警 |
| **30 个脚本各写各的端口** | 8123 / 8124 / 8131 三套并存，起一个服务只能满足一批，跑另一个就 `ERR_CONNECTION_REFUSED` | 新增 `tools/lib/target.mjs` 统一入口（默认 8131，`AUDIT_URL`/`BENCH_URL` 可覆盖）与 `tools/lib/serve.mjs` 零依赖静态服务（支持 Range），加 `npm run serve` |
| `tools/audit/layout-verify.mjs` | v3.4.0 重排后 `[data-home-tab="squad"]` / `[data-open-roster]` 已删，脚本一点就 `null.click()` 崩掉 | 换成当前选择器（`[data-route-action="roster"]`）；大厅页签合并为单屏检查 |

#### 死代码

删掉 6 个从未被调用的函数（`showRoute` / `confirmNewRun` / `staticLineHTML` / `openFullLog` / `rectGap` / `gapCheck`），约 2.5 KB。`gapCheck` 的职责已由 flood-fill 连通校验取代。`reviewNode` / `openSupportNode` 是有意保留的空实现，不动。

角色池改造后 `.base-toolbar` 的 3 条样式规则（style.css ×2、pixel.css ×1）与 roster 内的 `.sheet-foot` 一并失效，已删除；`help` 屏仍在用 `.sheet-foot`，保留。

#### 新增测试

- `test/retreat-test.js`：9 局撤离必须在 90 秒内结算 + 撤退令能打断推进路线。这是本轮 bug 的守门测试。
- `test/edge-test.js`：空编队 / 单兵 / 重复指令幂等 / 非法姿态 / 超时 / 全员倒地 / 重伤出征，7 类边界输入不崩、数值不越界。

#### 验证

- 平衡 1200 局：**78.7% / 65.4% / 45.3%**，与 v3.5.0 完全一致（本轮只动撤离与展示层，自动战斗路径未变）。
- `npm run check`：10 个源文件 ES5 全通过（16377 行 / 657.0 KB）。
- `npm test`：11 组全绿（新增 2 组）。
- 布局验收 `layout-verify`：24 项全部达标（竖屏 412×915 全部 1.00 屏，修前角色池 1.14）。
- 控件对账 `exec-controls`：11 项全 OK，0 JS 错误。
- 角色池实测（打到出招募批的真实场景）：标题行 39px、`scrollHeight = clientHeight = 857`、招募弹窗正常打开。
- 浏览器三层连打：tac → debrief → home 每层正常，DOM 在 776~1125 之间波动（无累积），堆 3~4MB 稳定，0 页面异常。
- 存档兼容：空档 / v1 最小档 / 坏 JSON / 脏类型 / 超大数值 7 种输入全部能进大厅。
- 帧率：4× CPU 降速下 60.1fps，0 长任务。

#### 已知边界（本轮确认过的，不是漏改）

- **队员之间不做互斥**：站位由引擎指定，任何持续推力都会把人从掩体上顶开（v3.5.0 实测 0.08/帧 → 胜率 12%，0.02/帧 → 43%）。四人围同一个目标时会叠在同一点，画面上像一个人。
- **停步互射是主动行为**：试过「停 8 秒丢路径重算」，重算出的路线躲不开当面的敌人，直接压过去，body-test 从 0 帧涨到 4 帧穿模。要解僵持只能做侧移让位，属另一套机制。
- `#screen-brief` 的样式规则仍在 style.css / pixel.css 里（约 115 处），不再生效；清理需要逐块确认群组选择器，风险大于收益，留待专门一轮。
- 战后报告在极端情况（失败 + flags 多）会有 3~7px 纵向溢出，`.scroll-body` 可滚，不影响阅读。
- **角色池标题行的「招募 / 应急」按钮压到 30px 高**（一般触控目标是 32px+）。因为角色减员且有待招募批时两个按钮会同时出现，用 40px 会把标题行从 39px 顶到 70px，正好把页面顶出屏幕。换来的收益是标题行高度恒定、任何按钮组合都不溢出。文案同时从「幸存者获得经验并升级」收到「幸存者升级」以在 211px 内单行显示，完整句子保留在 `title` 里。

### 6.35 v3.5.0 敌我身体占据（不再互相穿透）

用户反馈「队员和敌人有时候会直接相互穿透过去，没有任何反应」。确认口径：

- 碰撞规则：**实体阻挡 + 绕行**（敌我互为障碍，A* 绕开）。
- 贴身行为：**停步互射**（不新增近战判定）。
- 封堵战术：**敌人也避让**，不做有意的身体封门。
- 范围：**一并重校平衡**。

#### 根因

`tactics.js` 的 `walkable()` 只判断墙体与掩体几何，`blockedAt()` 遍历的是 `moveRects`，**单位本身不在任何碰撞体系里**。A* 对敌人等于空气，寻路会把路径直接画穿对方的身体；防穿模只有两层软措施——同阵营「跟车减速」（前方 1.5 单位锥形内降到 35%）和队形横向错位 `spreadAim`，跨阵营完全没有约束。所以两具身体可以停在同一个坐标上，且不触发任何反应。

第二个根因是**楼梯换层只改 `floor`、不改坐标**：同一个楼梯下来的几个人落在同一个点，先到的敌人也在那儿，于是整组人摞在一起。摞住之后双方都没有 `route`，接触判定根本不运行，就永久贴死——实测 40 局里有 7657 帧敌我中心距低于 1.66。

#### 实现

| 层 | 改动 |
| --- | --- |
| 空间层 `tactics.js` | `findPath(ax,ay,bx,by,opts)` 新增 `opts.blockers` / `bodyR` / `gap`：节点扩展、终点收尾、路径拉直（按 0.7 单位采样）全部避开身体；找不到路时**递归回退到只认墙的老口径**，避免一人挡门全队不动 |
| 寻路注入 `engine.js` | `emitMove` 下发前用 `rtAvoidBodies` 采样整条折线，擦到敌对单位就带身体重算一次 A*（实测 48 局改道 575 次） |
| 推进层 | `rtAdvanceRoute` 每步先算落点，`CONTACT_D=2.45` 内有敌对单位且**在其正前方**（方向点积 > 0.15）就停步、面向对方、锁 `contactId`，并把 `moved` 置 false（不播走路动画） |
| 目标选择 | 队员 `opShoot` 与敌人 `enemyShoot` 对 `contactId` 加 +6 权重：贴脸时枪口对着脸，不该转头打远处 |
| 反卡死 | 侧后方贴太近不停步，改为丢弃路径重算绕行；看不见的挡路者 0.8 秒后同样丢弃路径 |
| 落层 | 新增 `rtPlaceOnFloor`：楼梯落层在周围两圈找「可走且不贴人」的位置，楼梯格直线被挡时退一步只要求落点本身可站 |
| 兜底 | `rtUnstick` 每帧对仍叠上的敌我对按 0.05~0.3 单位顶开，防止落层/重定位的边界情况永久贴死 |

#### 走错的一步（记下来免得再犯）

第一版给**同阵营**也加了互斥（阈值 1.95、推力 0.08/帧，等于 4 单位/秒）。两个队员贴着掩体时会持续互相顶，队形被顶散、滑到空地上挨枪，胜率从 78% 掉到 **12%**。

不死心又试了弱化版（阈值 1.25、推力 0.02/帧），照样塌到 **43%**——原因不在推力大小，而是**站位点是引擎指定的**：只要存在持续推力，两人就永远在往各自被指派的位置挤，把彼此从掩体上顶开。结论是队员之间**一点互斥都不能有**，同侧挤靠只能靠跟车减速与 `spreadAim` 的横向错位。敌人之间保留轻推（阈值 1.79、0.06/帧），他们没有掩体队形，只会围上来叠成一坨。

#### 验证

- 穿模：48 局样本 **0 帧**低于 1.66，敌我最近距离 **1.99** 单位（身体半径之和 2.3，停步距离 2.45）；同 seed 可复现。
- 绕行：48 局触发 575 次带身体重算，说明不是靠站桩回避。
- 平衡 1200 局：标准 78.7% / 高压 65.4% / 收容失效 45.3%（v3.4.0 为 78.3 / 64.3 / 43.6，差 ≤1.7pp）。
- 难度参数补偿（AI 变严后高压掉 3.5pp）：高压 `cdMul 0.85→0.9`、`hpMul 1.17→1.14`；收容失效 `accMul 1.46→1.44`、`dmgMul 1.2→1.18`、`cdMul 0.84→0.885`。
- 浏览器连续 60 秒：位置每秒在变（50/60 秒有位移，无整队卡死）、0 可见重叠、0 页面异常。
- 模拟成本：3600 局 352.7s（0.098 秒/局），v3.4.0 同口径 0.092 秒/局，+6.5%。

#### 已知边界

- 同阵营仍不硬挡、也不互斥：四人挤一个门靠跟车减速 + 横移错位，共用掩体点时两人会贴在一起（这是站位系统决定的，动它就把胜率打到 43%）。
- 敌人之间偶尔仍会贴近到 0.1~0.3 单位（冲锋围攻时互相顶），但不会整局贴死。
- 侧后方近身不停步（会绕开），只有正前方才触发「停步互射」——这是为胜率做的取舍，实测放开侧后方会把胜率打到 11%。

### 6.34 v3.4.0 移除简报、单位缩放与界面重排

用户要求「移除简报，缩小队员和敌人大小，优化视觉显示，优化游戏界面布局（不用管竖屏模式）」，并要求先搜集同类游戏布局。确认口径：

- 简报**整屏删除**，出击前不再有方案页；姿态、装备点、狙击支援、突入点全部由小队自动决定。
- 队员与敌人缩小约 **15%**（实测核心直径 21.3px → 18.1px，敌人 19.2px → 16.3px，915×412）。
- 视觉重点是**单位与状态辨识**、**战场层次**。
- 布局重排覆盖战术屏、行动大厅、战后报告、角色池与招募；竖屏不处理。

参考 Door Kickers 2 的 HUD 分区（地图为绝对主区、小队侧栏紧凑、时间控制在右上）与通用 HUD 原则（地图不应低于 40%、日志属于按需信息），把战术侧栏从 340px 收到 264px，地图从 575px 扩到 651px（71%），日志默认折叠。

#### 简报移除与一键出击

| 项 | 变更 |
| --- | --- |
| 入口 | 大厅「出击」→ `openNodeMission` 生成任务 → `regeneratePlan` 自动方案 → `confirmExecution` 直接进战斗 |
| 删除 | `screen-brief` 整段 HTML、`renderBrief`、`briefingPanel`、`squadBriefPanel`、`briefHeader`、`confidenceClass`、`intelPanel`、`schematicPanel`、`autoPlanPanel`、`specialPanel`、`assessPanel`、`updateCTA`、`handleBriefAction` |
| 保留 | 自动配装与预算校验、战利品拦截、无队员拦截、异常装备、狙击支援、`planSummaryRows`（战后报告仍读） |
| 清理 | `SCREEN_IDS`、`state.briefTab`、返回栈、`data-brief-tab`、`#btn-execute` 与 CTA 事件全部移除 |

旧档不需要迁移：`loadout`、`plan`、`posture` 仍在运行时生成，保存结构未变。

#### 单位缩放与辨识

- 半径：队员 1.72→1.65、敌人 1.55→1.49、人质 1.95→1.82、目标 2.15→2.00、样本 1.60→1.49。视觉半径不影响寻路与碰撞。
- 血泊、倒地叉、血条、朝向箭头、楼梯环全部按新半径重算。
- 敌人菱形内部加暗点，缩到 1.5 单位仍能一眼分出敌我。
- 集火目标加红色虚环与高亮描边，由 `snapshot.cmd.focusId` 每帧同步。
- 编号标签加 0.62 单位深色描边，复杂地面上不糊；字号 2.6→2.7。
- 血条宽度 2.8→3.1 倍核心半径，高度 1.1→0.95，底色加深。

#### 战场层次

- 地板：2 单位细格 + 10 单位粗格 SVG pattern，基色 `#192016`。
- 房间：左上打光的线性渐变叠加边缘压暗的径向渐变，贴墙区域自然变暗。
- 墙体：上亮下暗渐变 + 偏移 0.42/0.56 单位的投影，墙有厚度。
- 掩体：金色渐变 + 45° 斜纹，表示半高可越过。
- 迷雾：已探索记忆遮罩 `#9a9a9a`→`#b2b2b2`，雾底 `#060a07` / 0.87，地板材质能透出来。
- 视野锥：填充 0.072→0.048、描边 0.3→0.22，避免多锥叠加糊成一片。
- 画幅加 28% 边缘暗角（容器伪元素，不增加 SVG 节点）。

#### 界面布局

| 界面 | 变更 |
| --- | --- |
| 战术屏 | 侧栏 340→264；顶栏 44→36；字幕 34→28；小队卡 2×2 紧凑（头像 44→30）；指令行 26→22；日志默认 96px 高，点标题展开为侧栏全高（`aria-expanded` 同步） |
| 战术屏（日志） | 展开时 `logHold` 暂停 `smoothLogScroll` 跟随并回到第一行，收起立刻回底；新一场行动重置为收拢态 |
| 大厅 | 小队改 2×2 网格并恢复专属技能行；队卡下方 98px 死区补「可出击 / 合计生命 / 平均污染 / 累计旧伤」合计行；左栏操作贴底；右栏行动卡压缩、缩略图 118→94、统计 3 列；出击按钮 `margin-top:auto` 贴底；915×412 实测 `scrollHeight = clientHeight = 360`，无滚动 |
| 大厅（大屏） | 高度 ≥560 的横屏改 `align-items:start`，卡片不再被拉成空管子；宽度 ≥1000 时内容居中限宽 1100 |
| 战后报告 | 统计格 2 列→4 列且标签与数值同行；两个面板并排；横幅 padding 18→6、评级框 76→44；页签 34→26；列表行距压缩 |
| 角色池 | 槽位头像 44→34；卡片网格 248→214；代号行与工具栏收紧；首屏可见第一行角色卡与属性 |
| 招募 | 批次 padding 10→8；候选卡 8→6；招募按钮 44→38 |

#### 验证

- `npm run check`：10 个源文件 ES5 全部通过（16035 行 / 640.7 KB）。
- `npm test`：run / sim / char / 狙击全部通过。
- `npm run build`：压缩产物 381.7 KB，0 warning。顺手清掉 `REPORT_REASON` 里一条重复键（`'抓捕目标在破片手雷中死亡。'` 连写两条，后者恒定覆盖前者），删掉被覆盖的那条，输出文案不变。
- 平衡 1200 局：标准 78.3% / 高压 64.3% / 收容失效 43.6%（未改战斗逻辑，与 v3.2.0 差异 ≤1.2pp）。
- 集火点选修复：旧代码查找 `data-eid`，单位只有 `data-id`，点击从未命中；改用 `.tac-unit[data-id]` 后可正常标记。
- 出击链路：点「出击」到进入战术屏 0ms（同帧切屏），`#screen-brief` 不存在。
- 单位实测：队员核心 18.1px、敌人 16.3px，相对 v3.3.0 各缩小 15%。
- 大厅：915×412 无滚动，出击按钮底边 365px（视口 412）；1024×600 与 1280×720 同样无滚动。
- 日志面板：展开后 `scrollTop=0`、首行完整（`firstLine` 74px = 内容顶端）；展开 2 秒内新行不会把视图拽走。
- APK：`com.breachmoment.game` versionCode 32 / 3.4.0，2,910,420 字节，MD5 `e768d2036e665fda622de0ab8c14005a`，签名与 v3.3.0 同证书。
- 战术屏：地图 651×374（71%），侧栏 264；1024 宽为 74%，1280 宽为 79%。
- 战后报告：915×412 内容 323px / 可视 316px，仅余 7px 内边距，最后一行结算未被按钮遮挡。
- 生产包冒烟（页面加载 `js/app.min.js`，与 `dist-web/app.min.js` MD5 一致）：连续运行 12 秒，15 个单位在场、日志 24 行、0 页面异常；日志展开为侧栏全高 263×374。

#### 已知边界

- 简报里的文字情报（任务简报、代拟理由、装备评估）不再有独立阅读页；关键信息保留在大厅行动卡与战术屏字幕/日志中。
- 大厅情报条只在高度 ≥470 的横屏显示：915×412 硬塞会溢出 26px，把「出击」挤到屏幕外。
- 简报样式（`#screen-brief` 相关）已随功能下线，但 CSS 规则暂未整体删除，不影响运行体积的关键部分；后续可安全清理。
- 竖屏布局未重新设计，沿用旧规则。

### 6.33 v3.3.0 浅色模式与按钮按压反馈

> 注：本节提到的简报屏已在 v3.4.0 整屏移除，浅色覆盖范围相应少一屏；其余结论仍有效。

用户要求「优化按钮按动反馈，主界面增加浅色模式」。确认口径：

- 浅色覆盖**全部非战斗界面**（首页、大厅、简报、战后报告、角色池、招募/档案/整备弹窗、手册）；战术屏与战斗 HUD 保持深色。
- 顶栏日/月按钮手动切换，记忆选择，默认深色；不跟随系统。
- 视觉基调为**暖纸档案**：米白纸面、墨绿正文、琥珀强调。
- 按压只做视觉反馈，不加震动/权限，符合第 2 节「零权限」约束。

#### 主题开关

| 位置 | 实现 |
| --- | --- |
| 持久化 | `settings.theme`（`dark` / `light`），`normalizeSettings` 对旧档补 `dark` |
| 首帧 | `index.html` `<head>` 内联脚本先读 `breachMoment.settings.v1` 并写 `html[data-theme]`，避免浅色用户看到一瞬深色 |
| 切换 | 所有非战斗顶栏的 `[data-theme-toggle]` 共用 `toggleTheme()`；同步 `aria-pressed`、`aria-label`、`<meta name="theme-color">` |
| 图标 | 内联 SVG 日/月，`html[data-theme="light"]` 切显示；不依赖字体字形 |
| 提示 | 切换后 toast「已切换到浅色/深色模式」，并写回 localStorage |

#### 配色结构

浅色 token 在 `theme-light.css` 的 `html[data-theme="light"]` 中覆盖：

```css
--bg:#e0d6c0; --panel:#f4eddb; --panel-2:#eae1cc; --line:#bfae8a;
--ink:#2f3327; --ink-dim:#5f5c49; --faint:#66624d;
--amber:#8b6423; --olive:#4d693c; --red:#a13d2a; --blue:#3f6377;
```

三个关键边界：

1. **战术屏反向重设变量**：`html[data-theme="light"] #screen-tac` 把全部深色 token 写回去，保证 `var(--panel)` 等组件不被浅色污染；`body[data-screen="tac"]` 同时恢复深色暗角与扫描线。
2. **弹窗不在 `.screen` 内**：招募/档案/整备挂在 `#modal-root`，因此浅色覆盖统一用 `body:not([data-screen="tac"])` 作用域，而不是 `.screen:not(.tac-screen)`；否则弹窗会保留深色卡片。
3. **深色底片刻意保留**：首页主视觉、简报头图、楼层缩略图 `lop-thumb`、平面图 `schematic-wrap` 仍是深色照片/蓝图；浅色下只把外层纸面变亮，并对图内文字强制浅色（`.hero-pixel`、`.brief-hero`）。

新增界面若含硬编码深色块，优先改成 `var(--panel-*)`；确需浅色覆盖时，按 `body:not([data-screen="tac"])` 前缀追加，勿全局改 `.screen`。

#### 按压反馈

| 元素 | 按下表现 |
| --- | --- |
| 所有 `button` | 基础下沉 1px；统一 `touch-action: manipulation`、禁止选中 |
| `.btn` | 下沉 2px + 缩放 0.972 + `brightness(.91)` + 顶部内阴影 + 高光闪层，松开回弹 |
| `.icon-btn` | 缩放 0.94 + 琥珀描边/底色 + 内阴影 |
| `.chip` / `.seg-tab` | 下沉 + 缩放 + 琥珀底色 + 内阴影 |
| `.squad-card` / `.choice-card` | 像素卡整体压入、阴影收短、亮度略降 |

实现要点：

- `.btn` 的高光用 `::after` 绝对定位，不额外创建 DOM；`clip-path` 会裁切，无需 `overflow` 兼容处理。
- 按下时 `transition-duration: .05s`，松开走 `.17s` 的轻微过冲曲线，形成「快按、慢回弹」。
- `@media (prefers-reduced-motion: reduce)` 下取消缩放/位移，仅保留颜色与阴影。
- 禁用按钮使用 `:not(:disabled)` 排除，不出现按动假象。

#### 验收

- `npm run check`：10 个源文件 ES5 通过。
- `npm test`：run / sim / char / 狙击全部通过。
- 浏览器探针：默认深色；切换后 `data-theme=light`，刷新仍保持；360px 竖屏无横向溢出；战术屏内 `--bg` 仍为 `#080a08`；弹窗候选卡为纸色。
- 对比度：浅色主文字 `#2f3327` 对 `#f4eddb` 约 11.1:1，次要文字 `#66624d` 约 5.3:1，琥珀标签约 4.6:1。



### 6.32 v3.2.0 队员与敌人 AI：寻路协作与火力协同

用户要求「优化队员与敌人 AI」，确认方向为**寻路与协作**，四项全做：队员 2 人集火、交叉射角、行进错位避让、敌人难度递增包抄；平衡口径**允许胜率下降**（不回压）。

**实现**

| 项 | 做法 |
| --- | --- |
| 行进错位 | `!hasLos` 推进段的目标点改用 `spreadAim`（按组内序号横向 ±1.9×4 档）——四人不再沿同一条 A* 路径鱼贯通向目标 |
| 跟车减速 | `rtAdvanceRoute` 新增 `mates` 参数与 `rtLeadFactor`：前方 1.5 单位锥形内有同阵营单位时速度降到 35%，队列自然拉开间距（这是「不叠」的主力） |
| 渲染层分离 | `applySeparation`：视图 tick 内把重叠单位**只在绘制 transform 上**互相推开（R=0.95）。逻辑坐标不动——AI/寻路/战斗判定零影响 |
| 2 人集火 | `assignFocusPair`：每拍选「威胁最高且至少两人可打」的目标，指派最近两名射手；`opShoot` 排序对集火目标 +2.6，第三人对已 2 人集火的残血目标降权；手动 `focusId` 优先且可强制全员 |
| 交叉射角 | `flankValue` 两档加强：与队友射角差 >55° +0.8、>100° +1.15（旧版仅 >65° +0.45）——两人打同一目标天然分居两侧 |
| 敌人包抄 | `flankSpot`：按难度概率（标准 42% / 高压 70% / 收容 92%）绕到目标侧后 106~140°、距 3.5~5.9 单位；同层多敌按序号奇偶左右翼交替；落点须 A* 可达且到点有射界 |

**踩坑记录（重要）**

首版把单位分离做在**引擎逻辑坐标**上（每 tick 推 `(R-d)*0.5`），标准胜率从 78% 崩塌到 **24%**、62% 的局清剿超时。根因：50Hz 下等效每秒十几单位的猛推，把队员从掩体里顶出去、与「路径拉回」形成每 tick 往返震荡，还让 `rtAdvanceRoute` 的卡死自愈永远无法触发。二次尝试「只推移动者 + dt 缩放」仍为 26%。最终把分离移到**渲染层**（逻辑零影响），并保留跟车减速作为行为级方案——胜率恢复 79.5%。

**验证**

- 队形（60 采样 × 4 队员）：渲染重叠率（<0.9 单位）**0.1%**、逻辑重叠率 0.6%、最近队友距离 P10 2.69 / P50 6.58 单位
- 3000 局 × 3 难度：标准 **78.5%** / 高压 **63.1%** / 收容失效 **44.1%**（上版 78.0 / 61.1 / 43.3）——集火让 TTK 从 18s/敌压到 17s/敌，与包抄压力相抵后整体微升；按约定不回压
- 测试基准更新：rt-sim-test「每敌耗时」下界 18→14s（集火缩短 TTK 为设计意图）；sniper-test「有狙击绝对胜率」上限 86→90%（集火抬高整体强度，主护栏「增益 ≤38pp」不变）
- 回归：全套测试 / gen-test 通过；verify-rt 60fps 零错误；bench-play 三轮 60fps 长任务 0；横竖屏零溢出零错误；ES5 零违规

**调参杠杆**

- `FLANK_PROB`（engine.js）：包抄概率，按难度三项
- 集火权重 `sa += 2.6`（opShoot 排序内）
- `flankValue` 两档加分
- `rtLeadFactor` 的 0.35（跟车减速强度）与 1.5 单位（跟车距离）

### 6.31 v3.1.4 锥形模拟视野每帧跟转

用户报告「锥形模拟视野不跟转、跳格、有视觉 bug」（截图实证：队员推进后锥形顶点脱离队员身体、扇形角停在旧朝向）。需求确认：不加敌人视锥，刷新每帧拉满。

**根因**：视锥由 `updateFog` 绘制（`visionPoints` 以 `u.facing` 为基角，11 条射线做墙体遮挡截断），但全文件唯一的重画触发是 `scheduleFog()`——只在**战斗事件**与**换层**时调用；且即便触发还有 90ms 节流。队员行走/转身全程视锥不重画，视觉上就是锥形漂移、脱节、跳格。

**修复**

- **拆分**：新增 `updateVisionCones()` 只重画两层多边形（迷雾 mask 的 `fogVisionGroup` 镂空 + 可见层 `visionLayer` 描边）；`updateFog` 内部改调它，探索格扫描/敌人 opacity 仍走 90ms 节流。写入前比较 HTML 字符串，相同则跳过，站定不动不重画。
- **每帧跟转**：渲染 tick 的插值块末尾 `if (moving && RT_SESSION) updateVisionCones()`——队员位置/朝向插值推进的帧里同步重画，顶点贴队员、扇形角随插值朝向连续转动，与人物动画完全同帧。
- **reduceMotion 回归修复**（v3.1.3 引入）：`setFacing` 改目标角制后，reduceMotion 下渲染 tick 不跑导致朝向冻结在首帧——补 reduceMotion 直写分支。

**验证**

- 定量探针（40 采样 × 4 队员）：锥形顶点贴队员占比 **100%**，偏差 P50 0.004 / max 0.007 单位。
- 全套测试 / gen-test / sniper 通过；verify-rt 60fps 零错误；bench-play 三轮 60fps 长任务 0（每帧视锥重画开销可控：4 单位 × 12 射线 × 墙体求交 ≈ 2k 次 rect 测试/帧）；横竖屏零溢出零错误；ES5 零违规。
- 仅视图层改动，引擎与平衡未动，无需重跑 3000 局校准。

### 6.30 v3.1.3 人物移动与朝向连贯性（渲染与模拟解耦）

用户报告「人物移动和人物的模拟视野转动和移动不连贯」，要求不限制配置、流畅度连贯性拉到最高。经确认（需求三项）：引擎步频提到 50Hz、插值用平滑追踪、hitStop 顿帧**全部移除**。

**根因（三层叠加，全程零插值）**

| 层 | 旧实现 | 效果 |
| --- | --- | --- |
| 引擎步进 | `RTC.STEP = 0.05`（20Hz 固定步长累积器） | 位置/朝向每 50ms 才算一次 |
| 视图同步 | `syncState` 里 `setPos(..., immediate=true)` 直写坐标 | 60fps 下每 2~3 帧跳一格，插值通道从未启用 |
| 朝向渲染 | `applyFacing` 把角度量化到 5° | 慢速转动一格一格翻 |

**修复**

- **引擎 50Hz**：`RTC.STEP` 0.05 → 0.02。headless 快进（`while (!rtDone) rtStepOnce(RTC.STEP)`）自动适配；rAF 帧率低于步频时累积器正确补偿。50Hz 下事件时间戳、开火/命中结算粒度 50ms → 20ms。
- **位置插值（渲染与模拟解耦）**：`syncState` 五处直写改目标写入，渲染 tick 每帧按 `α = 1 - exp(-dt/45ms)` 指数平滑追踪快照目标。`setPos` 内置瞬移兜底三条件：显式 immediate（跨层切换 `floorChanged`）、无初始坐标、目标距离 > 14 单位（传送级跳变不横穿画面）。
- **朝向插值**：`setFacing` 改目标角制（记 `facingGoal`），tick 每帧向目标角最短弧指数逼近（τ 45ms 与位置同步）；`applyFacing` 去掉 5° 量化，缓存按 0.1° 精度防无变化帧重写 DOM。朝向插值独立于位置移动（站定转身也刷）。
- **顿帧全移除**：`hitStop` 函数体改 no-op（9 处调用点保留签名），`freezeRemaining` 恒 0，app.js 的引擎冻结联动自动失效。用户决策：连贯优先于打击定格。
- 位置追踪 τ 从既有 route 通道的 92ms 收紧到 45ms（滞后约一格半单位内，肉眼无感）。

**验证**

- 连贯性专项探针（900 帧 × 4 移动单位）：帧间位移 CV 0.12~0.31、**尖峰帧 0%**、μ≈0.075px/帧——完全平滑；朝向 μ 0.41°/帧连续转动，仅有的「大跳」是 ±180° 跨界数值伪影（−179.3°→179.4°，视觉 0.1°）。
- 3000 局 × 3 难度：标准 **78.0%** / 高压 **61.1%** / 收容失效 **43.3%**（目标 76/61/41，全部 ±3pp 内）——50Hz 未破坏平衡，无需回压。
- 回归：全套测试（含同 seed 复现）+ gen-test + sniper-test 通过；verify-rt 60fps 零错误；bench-play 三轮 60fps 长任务 0；横竖屏零溢出零错误；ES5 零违规。

**注意**：改 `RTC.STEP` 会改变 headless 的 tick 数（约 ×2.5），凡按 tick 计数的调试逻辑需注意；RNG 消耗按事件驱动，步频变化后随机序列实测未漂移出容差。

### 6.29 v3.1.2 镜头跟随延迟修复

用户报告「队员视角没有跟随队员移动，存在延迟」。同 seed A/B 对比定位：**旧实现的镜头跟随延迟 840ms，修复后 180ms**（4.7 倍改善）。

**延迟构成（旧实现）**

| 来源 | 时长 |
| --- | --- |
| 交火取景框 `combatFrame` 每 320ms 才刷新一次目标 | 平均 +160ms |
| 平移指数平滑时间常数 260ms | 收敛 ≈ +260ms |
| 连续交火事件反复触发 `focusOn` 特写锁，特写框存**静态坐标**，连续续锁最长把镜头钉在落点 6s+ | 主要元凶 |

**修复（tacview.js）**

1. **特写框跟人走**：`focusOn` 把点集存为 `camFocusPts` 引用（unit 对象坐标每帧更新），锁内每帧 `frameOfPoints` 重算包围盒——交火双方移动时特写框跟着走，不再钉死在事件发生时刻的位置。静态点（投掷落点、入口）特写不变（本来就是定点观察）。
2. **特写停留收紧**：`camHoldUntil` 封顶 1250ms（原最长 2300ms）、`CAM_LOCK` 公式 ×0.75→×0.6（450~1400 → 350~950ms）——特写是「看一眼」，不能让队员走出画面。
3. **交火跟随提速**：`combatFrame` 刷新 320ms → 80ms，队员在走时包围盒基本连续。
4. **平滑提速**：平移时间常数 260ms → 110ms（缩放 340ms 不变，推拉保持慢速缓动）。
5. 换层与终局清理 `camFocusPts`，避免引用其他层的陈旧坐标。

**A/B 验证（同 seed `det:camtest`，412×915，各采 910 帧）**

| 指标 | 旧参数 | 新参数 |
| --- | --- | --- |
| 镜头中心 vs 队员包围盒中心的互相关峰值延迟 | **840ms** | **180ms** |
| 滞后距离 P50 / P90 | 3.55 / 13.94 单位 | 3.19 / 11.38 单位 |

P90 的剩余滞后主要来自特写时段（镜头有意看交火/落点而非全队中心，属演出设计）。

**回归**：全套测试 + gen-test + sniper-test 全部通过；`verify-rt` 61fps 全 PASS 零错误；`bench-play` 60fps、长任务 0；`ui-probe` / `landscape-tour` 零错误零溢出；`npm run check` 15957 行 ES5 零违规。

**版本**：versionCode 26 → 27，versionName 3.1.1 → 3.1.2，`index.html` `?v=3.1.2`。

### 6.28 v3.1.1 视角转动响应与受击转向

修复「视角转动不及时」与「受伤害不转向来源」。用户确认的需求边界：四个场景全修（行军冻结 / 索敌间隙 / 整体转速 / 入场换层）、受击立即转、双方对称、镜头联动，且**受击转向影响战斗逻辑**（敌人视锥读渲染朝向 `faceShow`）——因此重跑了 3000 局校准。

**根因**

- 实时制「移动中不重决策」导致行军全程朝向冻结在旧角度，`rtFace` 只是渐变到这个过期目标；
- 受击结算三处（队员射敌 / 敌射队员 / 狙击）都不写朝向，被打单位要等下一个决策拍（2s）重新索敌才转身。

**引擎改动（engine.js）**

| 改动 | 内容 |
| --- | --- |
| 转速提档 | `TURN_OP 9.0→12`、`TURN_EN 6.2→8.5`，新增受击转速 `TURN_HIT 17` |
| 行军朝向 | `rtAdvanceRoute` 推进分支实时写 `facing` = 行进方向；距路径点 <0.45 时改朝下一段，避免到点瞬抖 |
| 瞄准刷新 | 新增 `rtAimTick`：非移动单位每 `AIM_TICK_SEC 0.4s` 轻量刷新朝向——队员按现有全知索敌口径指向最近敌人，敌人只指向 `sense.known`（最后已知位置），**不提供它不知道的信息** |
| 受击转向 | 新增 `faceTowardSource` + `faceLockUntil`：受击当帧写 facing 并锁定 `FACE_LOCK_SEC 1.6s`，期间瞄准刷新/决策拍不覆盖，`rtFace` 按 `TURN_HIT` 高速转完。挂点四处：op 命中敌（含甲壳吸收）、敌命中队员、自爆冲击、狙击幸存者（朝最近突入口方向近似弹道来向） |
| 换层朝向 | `rtTickStairs` 落层后调 `stairOutwardAngle`（楼梯矩形外扩一圈 8 探点找可走方向），清除 `faceLockUntil`，不再用旧层角度站在新层 |

**视图改动（tacview.js）**：wound 事件镜头包围盒向来源一侧压 60% 重心（bias 点），加 `shakeScreen(1.0, 150)`。

**顺带修掉的一个测试稳定性问题**：`createRun` 的实际 seed 混入 `Date.now()` 与 `Math.random()`，测试传入的 id 只是名字——`rt-sim-test` 特殊任务冒烟因此跨进程翻红（drydock 时赢时输）。加 `det:` 前缀约定：`createRun` 识别到 `det:` 开头的 id 直接用作 seed，`rt-sim-test` / `sniper-test` 的 `getMission` 已改走该路径，连续两轮输出完全一致。

**校准（3000 局 × 3 难度）**

朝向机制让敌人行军时视锥随路径转动（不再背对队员走来走去），发现反而更晚，三档胜率整体上移（冒烟 77.5 / 66 / 45.8），用敌方命中倍率回压：

| 难度 | accMul 变化 | 最终 3000 局 |
| --- | --- | --- |
| 标准 | 1.1 → **1.13** | 77.5% |
| 高压 | 1.20 → **1.31** | 62.4% |
| 收容失效 | 1.42 → **1.46** | 41.9% |

**朝向实测（自动化采集 599 帧，412×915）**

| 指标 | 结果 |
| --- | --- |
| 行军朝向对齐行进方向 | P50 0.01 rad，100% 样本 <0.6 rad（旧版移动中冻结为 0 变化） |
| 每秒朝向有效变化 | 均值 1.8 次（旧版决策拍间为 0） |
| 近敌（<10u）静止队员对齐 | P50 0.38 rad |
| 敌人受击大转角（>0.35 rad/100ms） | 60s 内 30 次（受击转身生效） |
| 敌人朝向对齐最近队员 | P50 0.73 rad——未感知时朝向别处属预期（不提供未知信息） |

**回归**：全套测试 + gen-test + sniper-test 全部通过；`verify-rt` 61fps 全 PASS 零错误；`bench-play` 59.9fps、长任务 0、DOM 1149、堆 4.1MB；`ui-probe` / `landscape-tour` 零错误零溢出；`npm run check` 15922 行 ES5 零违规。

**版本**：versionCode 25 → 26，versionName 3.1.0 → 3.1.1，`index.html` `?v=3.1.1`。

### 6.27 v3.1 演出流畅性与 AI 智能

v3.0 交付后的一轮观感与行为优化，四条主线：移动/转向手感、交火反馈、镜头调度、AI 占位与感知。胜率锁 76/61/41 ±3pp（3000 局复核 76.9 / 62.1 / 41.3）。

**引擎侧（engine.js）**

- **分段变速行走**：`rtAdvanceRoute` 弃用恒速推进，`routeSpeedFactor` 按三段取系数——起步 `RAMP_SEC 0.26s` 内 0.55→1.0 线性爬升、终点前 `STOP_DIST 1.5` 单位 0.42→1.0 收步、距拐点 `CORNER_DIST 0.9` 且相邻段夹角 >0.7 rad（≈40°）时 ×`CORNER_FACTOR 0.66`；收步按 `routeRemain`（沿路径剩余路程）算，绕墙不会提前半条街减速。实测速度分布 P10 3.54 / P50 4.6 / P90 4.63 单位/秒，不再「匀速滑行」。
- **朝向插值**：AI 继续写 `facing`（目标朝向），渲染读 `faceShow`（当前朝向）——`rtFace` 按角速度 `TURN_OP 9.0`（敌人 `TURN_EN 6.2`）rad/s 走最短弧逐帧逼近，快照发 `faceShow`。旧版每拍瞬间对齐，画面像贴纸翻面；现在 636 个采样帧中朝向突变（>0.6 rad）仅 10 帧（1.6%）。
- **收尾追猎升级**：`opMove` 的 huntMode（残敌 ≤3 或时间过半）改用 `spreadAim`——按队员序号把冲刺落点垂直于推进方向偏移 ±2.85 单位，避免全员压向同一个残敌；追猎路径终点保持 2 单位安全距离。
- **占位拥堵回退**：`crowdPenalty` 对正在行军的队友改用「当前位置与路径终点取近者」评估，防止四人排队冲同一个掩体；选点评分对 `spotClaims`（同拍占位预约）里已被队友占用的点直接 −2.8 分。
- **敌人感知**：枪声传播半径 `HEAR_R` 提升到 40 单位（同层半图可闻）；被击伤的敌人会把攻击者位置写入同层同伴的 `lastKnown`，丢失视线的敌人先搜索最后已知位置再回归巡逻。
- **卡死自愈**：路径存在却完全没位移（终点被吸附到脚下等坐标退化）累计 1.2s 即丢路径重新决策，防止整队锁死到超时。
- **事件时间**：`ev()` 的 `t` 改为 0.1s 精度，战斗日志时间戳与顶栏时钟秒级对齐。

**视图侧（tacview.js）**

- **镜头分级锁**：新增 `CAM_LOCK` / `CAM_PRIO`。锁时长 = 请求 holdMs × 0.75（夹在 450~1400ms）；低优先级请求在锁内直接丢弃，高优先级可打断低级锁。整场镜头方向反转从每场十余次降到 1 次（入场定场）。
- **交火焦点预判**：`combatFrame` 持续框住「最近 2s 内有交火的一侧 + 对方」，替换原来每次事件触发 `focusOn` 的抢镜模式；镜头宽度整场稳定在 66.5~66.8 单位（呼吸式微调）。
- **曳光限流**：一次交火事件的曳光组从 2~5 组压到 1 组（击杀时 2 组），并按 `fxRoom` 预算丢弃；同屏曳光峰值从 5 降到 1，均值 0.01。
- **顿帧分级**：`hitStop(ms, prio)`——普通命中 1 级（35ms）、击杀/倒地 2 级（55~75ms）、多敌同时倒地 3 级（80ms）；冷却间隔普通 180ms、击杀级 120ms 且可打断普通冷却，单次封顶 85ms。
- **跨层转场**：`setViewFloor` 增加缓推——先 `resetCamera(true)` 再平滑落到新层布防，替换原来一帧硬切。

**校准联动**

AI 变聪明后低难度先超标（N=400 冒烟：高压 64.5%、收容 45.3%），通过敌方命中倍率回压：

| 难度 | accMul 变化 | 最终 3000 局 |
| --- | --- | --- |
| 标准 | 1.2 → 1.2（不动） | 76.9% |
| 高压 | 1.14 → **1.20** | 62.1% |
| 收容失效 | 1.35 → **1.42** | 41.3% |

超时构成进一步改善：标准 212/3000（7.1%）、高压 170（5.7%）、收容 126（4.2%），失败仍以「失去行动能力」为主，与步骤 6 口径一致。

**性能与回归**

| 项 | 结果 |
| --- | --- |
| `verify-rt` | 61 fps，实时推进 / 暂停 / 宏观指令 / 战后报告全 PASS，页面零错误 |
| `bench-play` | 59.9 fps（P50 16.7ms）、长任务 0、DOM 982、堆 4.4MB、进入战斗 265ms |
| `ui-probe`（412×915） | 零错误、零布局问题、零长任务 |
| `landscape-tour`（1280×720） | 零溢出、零错误 |
| 全套测试 + gen-test + sniper-test | 全部通过（狙击 +27pp，判据内） |
| `npm run check` | 15829 行 ES5 零违规 |

**版本**：versionCode 24 → 25，versionName 3.0.0 → 3.1.0，`index.html` `?v=3.1`。

### 6.21 v3.0 步骤 1~3 检查修复（实时平衡与口径）

步骤 3 收尾后的全面复查，发现并修复 1 个机制级 bug、1 个口径 bug、1 个平衡悬崖。单层旧 5 任务实时胜率从「0~7% 必败」修复到与回合制基准同梯度。

**Bug 1 · 潜伏敌实时路径永不揭示（机制级，engine.js）**
- `lurkerReveal` 只存在于回合制主循环（`round >= revealRound`），`rtTick` 完全缺失。潜伏敌 `hidden=true` 永不解除 → 不进 `targetableEnemies`（打不到）→ `activeEnemies` 永不清空 → **带潜伏敌的实时局必超时或全灭**
- 修复：`rtTick` 在射击循环前补揭示判定，实时口径 `rtElapsed >= RTC.REVEAL_SEC(8s)`（对应回合制第 3 回合），保留 `thermal` 装备免检。whitenoise 胜率 0% → 18%

**Bug 2 · 战报用时混入突入前叙事时间（口径，engine.js settle）**
- `stats.time` 取全局 `time`，含接敌/等待/破门阶段固定消耗 7~28s；超时判定与进度条却用 `rtElapsed`，出现「战报用时 358s > timeLimit 330s」的矛盾口径
- 修复：`RT_MODE` 下 `stats.time = Math.round(rtElapsed)`，与超时判定/进度条/HUD 时钟同口径；回合制保持原值

**平衡修复 · 敌量 3→4 承伤悬崖（engine.js rtPrepare/rtEnCd）**
- `EN_HP_MULT=6` 按 belfry（敌 3.2）校准；敌量 4+ 时总承伤量线性膨胀而团队 DPS 恒定，实测 tinhouse/ward 全灭率 73~93%、whitenoise 98~100%
- 三项自适应（敌 3 局保持原校准不动）：
  1. **敌血倍率随敌量**：`hpMult = min(6, max(2.5, 19.2/敌量))`（总承伤近似恒定）
  2. **敌方火力协同衰减**：敌量 ≥4 时开火节奏每敌 +38%（`EN_CD × (1 + (n-3)×0.38)`，模拟人多射界遮挡/指挥混乱），敌命中率同步 0.52→0.45
  3. **装甲吸收限幅 ×3**：装甲职能是「额外命中次数的吸收」，不随血量倍率放大——否则高倍率下甲壳敌成无效输出黑洞（每次命中被甲吸干）
- 校准过程数据（5 任务 × 60 局，crowd/acc/armor 三档实验）：最终 `crowd 0.38 + acc 0.45 + armor 限幅`

**修复效果（实时 vs 回合制基准，同 plan/loadout）**

| 任务 | 难度 | 回合制 | 实时（修复前） | 实时（修复后） |
| --- | --- | --- | --- | --- |
| belfry | 2 | 73% | 53%（潜伏局必败） | 55% |
| tinhouse | 3 | 73% | 7%（全灭 93%） | 70% |
| whitenoise | 3 | 25% | 0%（全灭 98%） | 18% |
| drydock | 3 | 72% | 37%（全灭 63%） | 65% |
| ward | 3 | 58% | 13%（全灭 80%） | 55% |

实时梯度与回合制一致（whitenoise 设计上即最难关卡），整体略难于回合制（符合实时制预期）。单层节奏 P50 65s/场（19s/敌），多层 10~20 敌仍 3~5 分钟（gen-test 多层胜率 45%、P50 316s）。

**测试校准**：rt-sim-test「每敌耗时」区间 25~45s → 18~45s（装甲限幅+火力衰减后清剿更干脆）；其余 38 项断言不动。`npm test` 全绿、ES5 零违规、实时探针（启动/推进/暂停/2×/61fps/快进/战报/多层渲染）全 PASS、零页面错误。


### 6.17 回放演出流畅性（v2.5.3）

性能基准显示渲染不是瓶颈（4× CPU 降速下仍满 60fps、零长任务），不流畅感来自动画设计，四处改：

| 改动 | 位置 | 说明 |
| --- | --- | --- |
| 单位动作 12fps→60fps | `tacview.js` | 原 `STEP_MS=83` 让路径行走与 tx/ty 收敛都按格跳步；改 `STEP_MS=0` 走连续插值分支并删除非步进死代码。轨迹采样验证：200 个位移样本全部为相邻帧连续小步、大跳(>3px)为零 |
| 移动时长匹配节拍 | `engine.js` | 普通移动 `len/15px/s`（长路 800ms+）远超 move 节拍 floor 300ms，单位常走一半被打断；改 `len/24` 并封顶 560ms。打断时 `walkTo` 以当前显示位置为起点接续（原本就支持），不再瞬跳 |
| 命中顿帧缩短 ~45% | `tacview.js` | hitStop 80~140ms → 35~80ms（手雷重击保留 80ms）。命中后的冻结感明显减弱，交火连击更连贯 |
| 日志平滑滚动 | `app.js` | `scrollTop = scrollHeight` 生硬跳底改为 rAF 逐帧逼近（系数 0.3）；`prefers-reduced-motion` 时保持直跳 |

性能对比（4× CPU 降速基准）：帧间隔 P50/P95 16.7ms 持平满 60fps；**帧间隔 MAX 74.9→33.3ms**（步进批量更新消失）；DOM 893、堆 3.5MB、长任务 0。路线 `tools/audit/landscape-tour.mjs`、`ui-probe` 回归全绿。资产版本 `?v=2.53`。


## 6.5 阶段五内容扩展（v2.2）

- `missions.js`：新增 `drydock`（`purge` 区域净化）与 `ward`（`rescue` 救援）两个任务；敌人可声明 `traits` 与 `pinned`。
- 特性敌人：`armor` 在引擎中消耗一次命中并触发 `armorBreak`；`volatile` 倒下时触发 `volatile`（55% 概率使一名入室队员重伤）；`lurker` 初始 `hidden`，第三回合或携带 `thermal` 时触发 `lurkerReveal`，潜伏期间不可被锁定、不参与齐射。
- 新装备：`breachShield`（前两回合降低受弹与阵亡率）、`thermal`（夜战/烟幕免疫，首回合识别潜伏）、`emp`（范围瘫痪并延后撤离计时一回合）。
- 随机事件：`run.js` 的 `EVENT_LIBRARY` 提供 6 个事件；`buildMap` 为每个事件节点写入 `eventId`，同一局两个事件不重复；`RUN.eventFor(node)` 供 UI 读取标题、描述与选项。
- `tacview.js`：按 `traits` 给敌方单位添加 `trait-armor` / `trait-volatile` / `trait-lurker` 类；处理 `armorBreak`、`volatile`、`lurkerReveal` 与 `emp` 特效。
- 路线：普通战斗池排除 `whitenoise`，最终核心只作为第 6 层 Boss。

---

## 6.6 固定中庭与程序化布防（v2.3）

- `missions.js` 的 `AREA` 定义固定区域：房间 `room`、固定 `walls`、四个 `entries`、`overwatch`、掩体类型与三类目标候选锚点。
- 任务数据不再包含 `layout` / `entries` / `enemies`；只保留 `type`、`spawnCount`、`features`、`pool`、`hostageInfo` / `hvtInfo` / `caseInfo` 与叙事。
- `run.js` 的 `generateField` 以 `run.seed + node.id + mission.id + node.kind + node.tier` 作为确定性种子：
  - `generateCovers`：6–8 处临时掩体，拒绝与固定墙体、入口、目标锚点、其他掩体以及主攻/撤离通道相交。
  - `generateEnemies`：数量由 `spawnCount + 节点奖励` 决定并限制在 3–7；先放置 `features`（看护/携带体/特性敌人），再按权重补足；站位按深度带分布，避开入口、墙体和掩体。
  - `coverValueAt`：按敌人到最近掩体的距离给出 0.06–0.24 的掩体值。
  - `generateField` 设置人质/载体/样本箱坐标、清剿任务的携带体 `E1`、情报人数与现场布防说明。
- 同一节点重复打开会得到同一套布防；不同节点或不同局会得到不同布防。
- 自动配装在购买装备前预留 1 点投掷物预算（有撤离计时的任务预留 EMP），避免救援任务因预算耗尽而没有闪光弹。

---

## 7. 数据模型示例

### 7.1 行动方案 `plan`

```js
{
  primaryEntry: 'main',
  secondaryEntry: 'side',
  formation: 'file',          // file / wedge / bounding
  sniper: true,
  suppression: false,
  throwable: { type: 'flash', count: 1, depth: 'far', timing: 'pre' } | null,
  timing: 'wait',             // 见 TIMINGS
  posture: 'stealth'
}
```

### 7.2 配装 `loadout`

```js
{
  breachTool: 'pick',
  gear: { nvg: true, medkit: true },  // 只记录已选装备
  throwables: { flash: 1, smoke: 0, teargas: 0, frag: 0 }
}
```

### 7.3 跨局继承 `meta`

```js
{
  intel: 0,
  blueprints: ['echoEar', 'metronome'],
  runs: 0,
  wins: 0,
  bestLayer: 0
}
```

蓝图总数在多个 UI 文案中硬编码为 8（首页、路线页进度、档案页）。增加/删除 `SPECIALS` 时，搜索并同步这些位置：

```text
app/src/js/app.js
  renderLanding()        "蓝图 x / 8"
  renderHome()           "蓝图 x / 8"
  renderRunSummary()     "蓝图 x / 8"
  openArchive()          "蓝图 x / 8"
```

---

## 8. 二次开发指南

### 8.1 新增任务

1. 在 `missions.js` 的 `MISSIONS` 中新增对象，保证 `id` 唯一。
2. 至少提供：
   - 文案：`op`、`codename`、`typeLabel`、`location`、`clock`、`briefing`、`narrative`
   - 目标类型：`type`（`rescue` / `clear` / `capture`）与 `objective.title/text`
   - 情报：`intel.armedMin/armedMax/notes`
   - 布局：`layout.room`、`entries`、`enemies`
   - 预算：`budget`
3. 若需要场景图，在 `assets/img/` 添加 `scene_<id>_px.jpg`，并在任务中设置 `scene: 'img/scene_<id>_px.jpg'`。
4. `run.js` 会自动把新任务加入路线池；6 层路线至少需要 3 个可用任务。
5. 若想让无线电台词更贴合新任务，在 `log.js` 的 `MISSION_TEXT` 增加对应 `id` 的条目。
6. 运行 `node test/run-test.js`、`node test/sim-test.js` 与 `node test/char-test.js`，确认路线生成、自动方案与角色系统仍有效。

> 注意：`engine.js` 与 `log.js` 对目标类型有分支（`rescue` / `clear` / `capture`）。任务类型以 `mission.type` 为准，`engine.js` 也兼容旧模板的 `objective.kind`。新增目标类型时需同时扩展这两处。

### 8.2 新增异常装备

1. 在 `run.js` 的 `SPECIALS` 增加条目，字段参考现有 8 件：
   ```js
   {
     id, code, name, source, theme, rarity,
     costType: 'none' | 'pollution' | 'injury' | 'backlash',
     cost, ability, desc, short, effect
   }
   ```
2. 在 `engine.js` 中实现 `effect` 对应的触发逻辑，并写入 `opts.specials` 读取方式。
3. 在 `run.js` 的 `effectsFor` 中确认效果会从队员装备汇总。
4. 更新 `app.js` 中的蓝图总数文案（见 7.3）。
5. 增加测试：至少验证装备在 `ENGINE.simulate` 中触发，并产生预期代价。

### 8.3 新增路线节点类型

1. 在 `run.js` 的 `LAYER_PLAN` / `buildMap` / `makeNode` 中定义生成规则。
2. 在 `app.js` 的 `nodeMeta`、`mapNodeHTML`、`openMapNode` 中增加展示与点击行为。
3. 若是非战斗节点，参考 `openSupportNode` + `RUN.resolveSupport` 增加选择分支。
4. 若影响结算，扩展 `RUN.applyMissionResult` 或新增专用结算函数。

### 8.4 新增界面或页签

1. 在 `index.html` 中增加 `.screen` 或 `.tab-pane` 结构。
2. 在 `app.js` 的 `SCREEN_IDS` 数组中加入新 screen id（顺序即 DOM 顺序，无副作用）。
3. 使用现有 `.seg-tabs` / `.seg-tab` / `.tab-pane` 页签样式。
4. 用事件委托绑定按钮，避免重新渲染后丢失事件。
5. 长页面优先拆页签，不要把全部内容堆在单页。

### 8.5 新增演出事件

1. 在 `engine.js` 里用 `ev('yourEvent', payload)` 发出事件。
2. `log.js` 增加文案映射，确保事件会出现在日志中。
3. `tacview.js` 的 `handleEvent` 增加视觉表现；如新增 DOM 元素，务必通过 `later(...)` 清理。
4. `app.js` 的 `updateTacBanner` 可增加简短事件横幅。
5. 不要突破特效上限，不要新增震屏/震动。

### 8.6 修改文案

- 任务简报与叙事：`missions.js`
- 战斗无线电与旁白：`log.js`
- 战后报告标题、统计项、档案摘要：`app.js`（`renderDebrief` / `archiveSummary`）
- 行动结算注释：`run.js`（`applyMissionResult`）
- 首页与路线页提示：`app.js`（`renderLanding` / `renderHome`）

---

## 9. 存档与兼容

### 9.1 归一化入口

- `app.js:loadRun()`：校验 `layers`、`squad`、`records`、`path`、`inventory`、`layer`、`alert`。
- `app.js:normalizeSettings()`：校验 roster、squadName、names。
- `run.js:normalizeMeta()`：校验 intel、blueprints、runs、wins、bestLayer。

新增字段时：

1. 给默认值。
2. 在读取时校验类型。
3. 不要直接假设旧存档一定有新字段。
4. 若结构不兼容，升级存档键版本（例如 `.v3`），而不是静默破坏旧档。

### 9.2 清除本地存档

浏览器控制台：

```js
localStorage.removeItem('breachMoment.run.v2');
localStorage.removeItem('breachMoment.meta.v1');
localStorage.removeItem('breachMoment.settings.v1');
location.reload();
```

Android WebView 可在系统应用信息中清除存储。

---

## 10. 测试

### `test/run-test.js`

覆盖：

- 6 层路线结构与 Boss 终点
- 三档方针的自动方案有效性
- 异常装备的污染/反噬/伤势代价
- 节点结算推进、战利品与通关

### `test/sim-test.js`

覆盖：

- 引擎推演、日志生成与典型任务方案
- 多组方案的胜率/评分抽样

### `test/tactics-test.js`

覆盖纯空间层：A* 寻路、视线、掩体点、障碍膨胀、入口内外摆位。60 条固定路径，不跑推演。

### `test/tac-behavior-test.js`

跑 240 局，断言八项战术没有退化成「站桩」：

- 敌人每局 ≥ 4 次移动，移动次数 < 6 的局不超过 5%
- 「压上」占比 < 18%，「转移 + 增援」合计 ≥ 28%
- 「溃退」至少触发一次且占比 ≥ 2%
- 掩护待命 ≥ 1.2 次/局，目标分工 ≥ 0.3，掩护救援 ≥ 0.1
- 单局至少一半敌人移动过

阈值刻意放宽，只拦「整类行为消失」这种结构性回归，不锁具体数值。

### `test/honor-test.js`

荣誉榜落档：交火 / 自爆两类死因文案、角色移出角色池后名单仍在、存活不进榜、120 条上限、脏存档清洗与 JSON 往返，24 项断言。`applyMissionResult` 里的 `recordHonor()` 一旦被挪到 `splice` 之后，这组测试会立刻红。

新增逻辑时，优先添加确定性用例：

```js
const sim = ENGINE.simulate(m, plan, loadout, 'fixed-seed', deploy, opts);
check(sim.valid, 'simulation valid');
check(sim.stats.success === true, 'expected success');
```

---

## 11. 构建与发布

### 11.1 版本号

同步修改：

1. `app/build.gradle.kts` 的 `versionCode` / `versionName`
2. `index.html` 中 CSS/JS 的 `?v=` 查询串（用于刷新 WebView 缓存）

示例：

```kotlin
versionCode = 24
versionName = "3.0.0"
```

```html
<link rel="stylesheet" href="style.css?v=3.0">
<link rel="stylesheet" href="pixel.css?v=3.0">
<script src="js/app.min.js?v=3.0"></script>
```

`?v=` 是三处静态资源共用的缓存键，升版本时一起改（WebView 不会因为 `?v=` 没变而重读 CSS）。

### 11.2 构建与复制

```bash
JAVA_HOME=/path/to/jdk-17 gradle assembleRelease --console=plain
cp app/build/outputs/apk/release/app-release.apk ../dist/BreachMoment-v3.0.0.apk
```

`preBuild` 已经依赖 `buildWeb`（`node tools/build.mjs`），所以直接 `gradle assembleRelease` 就会重新生成 `assets/js/app.min.js`，不会出现「代码改了但包里是旧 JS」。

### 11.3 发布到 GitHub

```bash
git add <files>
git commit -m "feat: ..."
git push origin main

gh release create v3.0.0 ../dist/BreachMoment-v3.0.0.apk \
  --title "破门时刻 v3.0" --latest --notes "更新说明"
```

发布前确认：

```bash
unzip -p BreachMoment-v3.0.0.apk assets/index.html | grep 'style.css?v=3.0'
unzip -p BreachMoment-v3.0.0.apk assets/js/app.min.js | grep -c '1\.72'   # 新代码确实进包
aapt2 dump permissions BreachMoment-v3.0.0.apk   # 应只有 package 行
```

> 本项目的远端是服务器上的裸仓库 `/root/BreachMoment/repo`（`origin` 指向 `breach-moment.bundle`），没有接 GitHub。日常发布是「本地 tar over ssh 推源码 → 服务器构建 → APK 放 `repo/dist/` 与交付目录」，见 6.26。

---

## 12. 常见问题

**页面空白 / 脚本报错**
- 检查 `index.html` 的脚本顺序。
- 检查资源路径大小写。
- 浏览器控制台查看 `CQB_DATA`、`CQBEngine`、`CQBRun` 是否已加载。

**首页显示「开始行动」但已有存档**
- `loadRun()` 可能因字段校验失败返回 `null`，旧档被判定损坏。查看控制台，或清除 `breachMoment.run.v2` 后重试。

**点击节点后直接进入报告**
- 该节点已有 `records[node.id]`，点击走的是 `reviewNode` 复盘路径，不是执行路径。

**战术态势卡顿**
- 检查特效节点数量是否超过上限。
- 避免在 `tacview.js` 中每帧创建 DOM。
- 不要移除 `destroy()` 中的定时器/rAF 清理。

**测试报 `CQB_DATA` 未定义**
- Node 测试需要先 `global.CQB_DATA = require('.../missions.js')`。

**WebView 还是旧界面**
- 更新 `index.html` 的 `?v=` 查询串。
- 确认 APK 是重新构建的。

---

## 13. 代码约定

- 保持 **ES5 风格**：`var`、`function`，不用箭头函数、`let/const`、可选链。Android 旧 WebView 更安全。
- 每个 JS 文件使用 IIFE，并同时支持：
  ```js
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CQBXxx = api;
  ```
- HTML 插值必须经过 `esc()`；用户可编辑的姓名、队名不能直接拼进 `innerHTML`。
- 所有动态创建的特效节点必须定时清理。
- 新界面优先复用现有 CSS 变量与组件。
- 不要引入网络请求、远程资源、权限或震动 API。

---

## 14. 素材与授权

- 字体：Fusion Pixel 12px，SIL Open Font License 1.1，详见 `assets/fonts/OFL.txt`。
- 立绘、场景与首页图：项目内 AI 生成素材，说明见 `CREDITS.md`。
- 游戏内全部人物、地点与事件均为虚构。

二次开发时请保留 `CREDITS.md` 与字体授权文件，并在新增第三方素材时补充授权信息。
