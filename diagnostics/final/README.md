# 3.15.1 候选版验收

候选版采用 `versionName=3.15.1`、`versionCode=53`，高于历史版的 52，沿用包名 `com.breachmoment.game` 和历史安装包的签名证书。候选包使用内置内容，GitHub 正式仓库和发布公钥待定。

## 服务器结果

- 源码检查和 40 个回归测试脚本通过。[源码检查](<../../../logs/final/check.log>) · [测试结果](<../../../logs/final/test.log>)
- Chromium 复核了实时撤离和成长、经历与轮休、回声壳封存与稳相夹配发、模拟更新与回退。[成长](<../../../logs/final/ui-step9.log>) · [经历](<../../../logs/final/ui-step10.log>) · [封存](<../../../logs/final/ui-step11.log>) · [更新](<../../../logs/final/ui-step12.log>)
- Android Release 构建成功。APK v2 签名、包名、版本、唯一网络权限、横屏声明、ZIP 完整性与对齐均通过，包内 HTML、JS、CSS 与当前构建一致。[Gradle 日志](<../../../logs/final/gradle-release.log>) · [APK 校验](<../../../logs/final/apk-verify.log>)
- 候选包为 2,979,534 字节。服务器产物与手机交付副本的 SHA-256 均为 `f174beeed96f1fab2b34e08af1569716120f78eb743b5ce8f6d9b3819fc2cd4f`。

## Android 真机验收

1. 在已有同签名历史版的设备上直接覆盖安装，检查打开游戏后原编成、档案和进行中的行动仍可读取。首次安装可先检查招募和创建行动。
2. 横屏进入战前整备并打一局，核对触控、战术画面、战报和返回大厅。关闭后重开一次，确认战果保留。
3. 断网重开游戏。在「手册 → 内容更新」确认当前为内置版，并检查档案和新行动可用。正式地址和公钥确定后，用签名测试内容验证实网检查、下载和回退。

```sh
bash build-release.sh --offline -PcontentRepo= -PcontentPublicKey=
python3 verify-release.py
```
