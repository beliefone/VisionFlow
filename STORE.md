# VisionFlow 扩展商店上架指南

GitHub 发布面向解压版用户。要让浏览器自动安装后续版本，开发者还需要向相应商店提交扩展。用户首次从商店安装后，应停用原解压版，避免同时触发两次指令。两个安装来源可能使用不同的扩展标识，切换前请记下重要设置。

## 1. 准备提交材料

在本项目源码根目录执行 `python3 build_extensions.py --store`。以下文件名以 v0.7.9 为例。生成的 ZIP 根目录可直接看到 `manifest.json`，也不含解压版的 GitHub 检查脚本和桌面更新工具。

| 提交渠道 | 上传文件 |
| --- | --- |
| Chrome 网上应用店、Microsoft Edge 加载项 | `VisionFlow-Chromium-Store-0.7.9.zip` |
| Firefox Add-ons（AMO） | `VisionFlow-Firefox-Store-0.7.9.zip` |

- **图标与截图**　[128 像素图标](extension/icon128.png) · [手势模式](store/gestures.png) · [点头模式](store/nod.png)。两张 1280 × 800 截图均来自 Chromium 商店包的模拟演示。根据各商店要求补充宣传素材。参阅 [Chrome 图片规范](https://developer.chrome.com/docs/webstore/images)。
- **隐私说明**　[公开页面](https://github.com/beliefone/VisionFlow/blob/main/PRIVACY.md)。提交前对照实际版本核对内容，并在商店后台填写开发者联系方式及隐私说明链接。
- **项目与支持**　[项目主页](https://github.com/beliefone/VisionFlow) · [问题反馈](https://github.com/beliefone/VisionFlow/issues)。
- **模型和依赖**　查看[来源与许可记录](extension/SOURCES.md)，核对各模型、数据集及运行库的分发条件，尤其是手框定位模型与 WebAssembly 依赖。随包保留许可文本，并准备审核所需的源码和构建资料。

## 2. 选择商店

### Chrome 网上应用店

1. 进入 [Chrome 开发者后台](https://chrome.google.com/webstore/devconsole)，使用 Google 账号完成[开发者注册及一次性缴费](https://developer.chrome.com/docs/webstore/register)，并开启[两步验证](https://developer.chrome.com/docs/webstore/program-policies/two-step-verification)。
2. 新增商品，上传 Chromium 商店包。填写名称、描述、分类、语言、截图和支持信息。
3. 在[隐私设置](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)说明单一用途、每项权限、数据处理和远程代码情况。设置分发范围，填写测试方法，然后[提交审核](https://developer.chrome.com/docs/webstore/publish)。提交时可选择审核通过后再手动发布。

### Microsoft Edge 加载项

1. 在 [Partner Center](https://partner.microsoft.com/dashboard) 使用 Microsoft 账号注册 Microsoft Edge 开发者计划。该计划[免注册费](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/create-dev-account)。
2. 打开 Edge 工作区、新建扩展、上传 Chromium 商店包。核对包信息，填写可用市场、隐私声明、商店介绍和测试说明，再[提交认证](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension)。

### Firefox Add-ons

1. 登录 [AMO 开发者中心](https://addons.mozilla.org/developers/)，提交新附加组件。希望用户在 Firefox 商店搜索、安装并接收更新时，选择在 addons.mozilla.org 上列出。
2. 上传 Firefox 商店包，检查自动验证报告。填写说明、许可、隐私和审核备注。保留已有扩展 ID `visionflow@beliefone.github.io`。参阅 [Mozilla 提交步骤](https://extensionworkshop.com/documentation/publish/submitting-an-add-on/)。
3. 本项目包含压缩过的第三方库和 WASM。根据 [Mozilla 源码提交要求](https://extensionworkshop.com/documentation/publish/source-code-submission/)提供相应的可读源码、准确依赖版本和复现说明。提供本项目对应标签、Python 3 环境、上面的构建命令及[上游资源清单](extension/SOURCES.md)。若审核要求单独上传源码包，请按要求附上材料。

## 3. 填写用途与权限

**用途说明参考**　视动在本机识别手势或点头，让用户免用键盘和鼠标操控当前视频页的播放、暂停、进度和换片。在抖音可选择开启点赞、收藏及取消操作，默认关闭。

| 权限或能力 | 在视动中的用途 |
| --- | --- |
| `storage` | 保存本机偏好和后台识别会话状态 |
| `offscreen`（Chromium） | 用户开启识别后，在收起控制台时继续在本机处理相机画面 |
| `contextMenus`（Chromium） | 从工具栏图标右键菜单打开控制台 |
| `activeTab`（Firefox） | 用户点击图标后，将控制台关联到当前标签页 |
| 六个视频站点的网页访问 | 识别受支持的页面，查找播放器和按钮，执行用户选择的指令 |
| 摄像头 | 用户主动启用并授权后，在本机识别手势、点头和可选的离屏状态 |

商店构建使用随包的脚本、WASM 与模型。提交时应核对实际上传包中的网络行为，如实说明本机处理、设置存储、用户主动导出和网站账号操作。各商店的隐私问卷需按其具体定义填写。

**审核测试步骤参考**　Chromium 右键点击扩展图标打开控制台，Firefox 直接点击图标。选择「模拟演示」，观察手势与指令记录。停止后改为「纯享懒人版」再做演示。此步骤不需要摄像头或登录。实机测试可打开公开的 YouTube 普通视频，在 Chromium 点击图标并授权相机，在 Firefox 通过小窗开启摄像头、连接视频页并开始控制。手势版张掌暂停、握拳播放，停止后确认相机释放。无需开启账号操作。

## 4. 后续更新

提高 `manifest.json` 中的版本号并同步控制台显示，重新构建商店包，向每家商店的**原有条目**上传新版并完成审核发布。浏览器按自身规则和用户设置更新。仅发布 GitHub Release 不会更新商店安装的扩展。参阅 [Chrome 更新机制](https://developer.chrome.com/docs/extensions/develop/concepts/extensions-update-lifecycle)、[Edge 更新机制](https://learn.microsoft.com/en-us/microsoft-edge/extensions/update/auto-update)和 [Firefox 更新机制](https://extensionworkshop.com/documentation/manage/updating-your-extension/)。
