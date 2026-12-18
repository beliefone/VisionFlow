# 视动 v0.6.0 使用与开发指南

[返回首页](README.md)

## 第一次尝试

在 [B 站](https://www.bilibili.com/) 或 [YouTube](https://www.youtube.com/) 打开一个普通视频，播放到 20 秒左右。启动扩展后先放下手，等约半秒。张掌暂停，食指向右指，检查播放进度是否前进了约 10 秒。收回食指，再向左指，最后握拳播放。

想先测试摄像头时，可单独打开控制台，点「开启摄像头」。仅在连接了视频页后才会发送指令。点击「模拟演示」可以在不使用摄像头的情况下查看七种手势的合成信号。导入图片只做单帧检测，导入视频只做时序模拟。

## 两种启动模式

- Chromium 后台模式由工具栏按钮启动。小窗通过本机预览通道显示同一摄像头的画面。关闭小窗会停止预览，点击「停止后台」才会停止识别。设置会在后台重新生效，先放下手再操作。
- Firefox 使用独立小窗。先打开目标视频页，再点扩展图标，开启摄像头并确认连接。使用期间保持小窗打开。调整灵敏度或保持时间后，请点「恢复控制」。换到另一个标签页操作前请关闭原小窗，再从新页面打开。
- 若浏览器拒绝访问摄像头，请检查浏览器及系统权限。使用扩展屏时可以保持笔记本屏幕打开并选择内置镜头。切换摄像头前先停止识别。

## 如何减少误触

单手入镜，食指指尖与指根之间保留足够的横向距离。单指的判定依据是指尖相对指根的方向，手在画面左侧或右侧都能操作。切换后至少放松 0.15 秒再做下一次，连续保持同一方向只执行一次。移动过快时会重新计时。一个方向直接转向另一个方向不会连续触发。

基础保持时间默认 850 毫秒。食指保持时间会随基础保持时间等比例调整，最短 100 毫秒。张掌比基础时间短 300 毫秒，握拳短 100 毫秒，两者均不短于 450 毫秒。食指判定完成即可发送指令，冷却 600 毫秒。其他静态手势还需经过约 360 毫秒的确认期，冷却 1.4 秒。看到进度条满时先放下手。

离屏检测根据人脸是否出现、视线和朝向估计，弱光、侧坐和眼镜反光可能影响结果。停用后不会运行逐帧人脸检测。它不发送点赞、切换等手势指令。

## 网页控制

- 普通视频通过播放器的当前时间调整进度。到达开头或结尾时会限制在时长范围内。不对没有明确时长的直播执行跳转。
- 小红书需要视频笔记详情和可见的上下篇控件。YouTube Shorts 优先使用上下条按钮，找不到时尝试方向键。两者均不执行账号操作。
- 抖音推荐页会在当前标签页内存中保存最近最多 40 个视频标识，辅助核对上一条。刚启动时没有历史，可能无法核对。Windows 的「下一条」固定使用所选方式，不能确认时不补发。Mac 上如果能通过编号确定走错方向，最多纠正两步，手动操作会中止纠正。
- 仅抖音提供可选的点赞、收藏与取消。手动激活后才会尝试点击状态明确的按钮。出现“未确认”或“已跳过”时请核对页面。

## 从源码运行

直接在兼容 Chromium 的浏览器中加载 `extension` 文件夹即可。Firefox 请运行 `python3 build_extensions.py`，解压生成的 Firefox 专用 ZIP，临时载入其中的 manifest.json。Windows 可以将以下命令中的 python3 换为 py。

- 站点匹配和指令名称见 [sites.js](extension/sites.js)。[douyin.js](extension/douyin.js) 负责选择可见播放器并执行各站操作。
- [vision.mjs](extension/vision.mjs) 调用 MediaPipe 模型。[engine.mjs](extension/engine.mjs) 判断手势方向、保持时间、冷却和离屏暂停。
- [launch.js](extension/launch.js) 和 [offscreen.mjs](extension/offscreen.mjs) 管理后台识别。[panel.js](extension/panel.js) 是 Firefox 的小窗入口。
- [app.mjs](extension/app.mjs) 提供预览、设置、模拟演示与 CSV 日志。

### 测试

在项目根目录运行以下命令。Python 相关命令建议在独立的虚拟环境中执行。prepare_tests.py 从 MediaPipe 下载两张样例图片，校验摘要后生成离线预览文件 VisionFlow.html。样例和生成文件均不提交到仓库。

```sh
node --test tests/*.test.mjs
python3 -m pip install playwright==1.60.0
python3 -m playwright install chromium --no-shell
python3 prepare_tests.py
python3 tests/browser.py
python3 tests/background.py
python3 tests/navigation.py
python3 tests/windows.py
python3 tests/sites.py
python3 build_extensions.py
```

浏览器测试使用临时配置、模拟摄像头和本地页面。Windows 逻辑通过平台标识模拟。Firefox 另使用临时加载的测试扩展、模拟摄像头与本机视频页检查小窗连接和进度控制。上述测试不代表线上各站、全部浏览器和设备的兼容性或真人手势识别率。

模型来源及许可记录见 [第三方资源](extension/SOURCES.md)。
