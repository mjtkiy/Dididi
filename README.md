# 夜声 SleepVoice Mobile

这是“夜声 SleepVoice”的本地手机 App 版本，使用 Expo + React Native + TypeScript。它不依赖后端服务，录音、声音电平分析和历史摘要默认都在手机本地完成。

## 当前能力

App 支持麦克风权限申请、开始/暂停/继续/结束录音、录音时长显示、实时电平读数、声音事件和疑似说话标记，以及使用 AsyncStorage 保存历史夜晚摘要。Android 配置了麦克风和前台麦克风权限，录音模式支持锁屏后继续运行，但不同 Android 厂商的省电策略可能仍会影响后台行为。

“疑似说话”是基于录音电平和持续时间的本地启发式提示，不是医疗诊断，也不是完整的语音识别模型。

## 在自己的手机上试用

1. 在电脑上进入本目录并运行 `npm install`。
2. 运行 `npx expo start`。
3. Android 手机上安装 Expo Go，并让手机和电脑处于同一网络。
4. 用 Expo Go 扫描终端里显示的二维码。
5. 在 App 内允许麦克风权限，即可开始录音。

## 生成独立安装包

项目已经生成 `android/` 和 `ios/` 原生目录，并设置了正式包名 `com.sleepvoice.app`。当前执行环境没有 Android SDK/`adb`，因此尚未在这里直接输出 APK。拥有 Android SDK 的电脑可以运行 `npx expo run:android`；也可以在具备构建能力的环境中使用 Expo/EAS 生成 APK 或 iOS 构建包。

## 检查命令

```bash
npx tsc --noEmit
npx expo-doctor
npx expo export --platform web
```
