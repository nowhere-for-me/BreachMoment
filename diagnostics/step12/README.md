# 步骤十二 · 签名内容更新

## 完成简报

- 在「手册 → 内容更新」手动检查 GitHub Releases，查看签名清单中的版本、大小和说明后确认下载。
- 更新范围为现有异常装备档案的正文、新行动的补充简报和五类任务的生成权重。更新页显示当前版本，可切换最近两个已验证的版本或内置版。
- 服务器源码、Android Java 编译、离线下载夹具及 Chromium 流程验收通过。正式 GitHub 仓库和发布公钥留待接入确认，Android 真机验收与 APK 打包安排在最终阶段。

## 更新行为

清单和内容包各自使用 RSA-SHA256 签名。客户端校验协议版本、内容版本、签名、清单声明的下载字节数及内容包载荷的 SHA-256。下载来自预配置的 GitHub 仓库，重定向只允许 GitHub 和明确列出的 HTTPS 发布附件域名。清单和内容包的上限分别为 4 KiB 与 128 KiB。网络失败、校验失败或存储写入失败时，已启用的版本继续生效。重启时重新验证缓存，损坏时使用仍可验证的包或内置内容。

档案正文在下次打开时读取所选版本。生成行动时采样一次当前任务权重，把补充简报和版本号存入该行动。继续旧行动、返看战报和切换内容版本都沿用当时保存的任务数据。任务类型的五项权重各为 1–20 的整数，内置版均等。

## 发布格式与接入

维护者准备 UTF-8 JSON 载荷，例如：

```json
{
  "kind": "breachmoment-content-pack",
  "protocol": 1,
  "revision": 1,
  "archive": {"phaseClamp": "档案正文"},
  "brief": {"rescue": "救援行动补充简报"},
  "weights": {"rescue": 2, "capture": 1, "clear": 1, "recover": 1, "sabotage": 1}
}
```

`revision` 逐次递增，范围 1 到 2147483647。档案条目使用现有装备 ID，每条最多 600 个 UTF-16 代码单元。简报按任务类型填写，每条最多 180 个代码单元，留空的映射可写为 `{}`。发布说明最多 400 个代码单元。签名私钥由发布方离线保管，客户端构建参数只需要公开仓库 `contentRepo=OWNER/REPO` 和密钥对应的 DER SPKI Base64 `contentPublicKey`。

```sh
node tools/sign-content.mjs pack.json notes.txt /path/to/publisher-private.pem /path/to/new-release-dir
```

工具验证结构并写出两个签名文件，同时输出 tag 和公钥。把两份文件作为同一个 `content-v<revision>` Release 的附件发布，并将该 Release 设为 Latest。客户端从 Latest 获取 `content-manifest.json`，根据其中签名后的版本号从对应 tag 获取 `content-pack.json`。正式接入前，未填写仓库或公钥的构建使用内置内容。

## 验收与复现

- 源码检查、Web 资源构建和完整 40 个测试脚本通过。覆盖不自动请求、必须确认下载、坏签名、错误协议、非法字段、摘要不符、存储失败、版本切换、离线缓存和旧行动保留。[源码检查](<../../../logs/step12/check.log>) · [Web 构建](<../../../logs/step12/web-build.log>) · [完整测试](<../../../logs/step12/test.log>)
- Android SDK 35 离线完成 Java 编译。JVM 夹具使用 Android 工具类替身，完成 212 项断言和 18 次模拟 HTTPS 请求，涵盖签名、序列化、跳转边界、下载大小和请求状态。签名命令另用临时测试密钥生成一套文件，核对了版本、字节数、摘要及两份签名。[原生验证日志](<../../../logs/step12/android-native-fixture.log>)
- Chromium 通过模拟 Android 桥验证手动确认、重载缓存、恢复内置版、旧行动保留及新行动展示更新简报。包含标签样式的测试文字按纯文本显示。第 11 步浏览器流程也通过回归。[更新验收日志](<../../../logs/step12/ui.log>) · [回声壳回归日志](<../../../logs/step12/step11-regression.log>) · [确认下载](<../../../logs/step12/confirm.png>) · [版本回退](<../../../logs/step12/rollback.png>)

```sh
npm run check
npm run build
npm test
node test/step12-ui.mjs /path/to/chromium
bash ../logs/step12/native-fixture/run.sh
gradle --offline :app:compileDebugJavaWithJavac -x :app:buildWeb
```
