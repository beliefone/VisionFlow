# 第三方资源记录

- [@mediapipe/tasks-vision 0.10.35](https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-0.10.35.tgz)，使用 npm 发布包的 vision_bundle.mjs、wasm 和 package.json，下载时对照 npm 的 dist.integrity 校验 SHA-512。运行库按 Apache-2.0 发布，许可文本见 [vendor/LICENSE](vendor/LICENSE)。
- [Face Landmarker float16 v1](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task)，模型 SHA-256 为 `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff`。参阅 [模型说明](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker) 和 [表情系数模型卡](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Blendshape%20V2.pdf)。
- [Gesture Recognizer float16 v1](https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task)，模型 SHA-256 为 `97952348cf6a6a4915c2ea1496b4b37ebabc50cbbf80571435643c455f2b0482`。参阅 [模型说明](https://ai.google.dev/edge/mediapipe/solutions/vision/gesture_recognizer)。
- 可选样例  [portrait.jpg](https://storage.googleapis.com/mediapipe-assets/portrait.jpg) 和 [thumb_up.jpg](https://storage.googleapis.com/mediapipe-assets/thumb_up.jpg) 是 MediaPipe 测试素材，只用于本地功能验证。仓库和插件包不包含照片，开发者可用 prepare_tests.py 单独获取。

## 上游许可说明

MediaPipe 由 The MediaPipe Authors 提供。本项目附带未修改的模型文件及运行库。参阅 [MediaPipe 维护者对代码和模型许可的说明](https://github.com/google-ai-edge/mediapipe/issues/6355)、[Face Landmarker 说明](https://github.com/google-ai-edge/mediapipe-samples/issues/407) 和 [Apache 2.0 许可文本](vendor/LICENSE)。这些说明仅针对上游资源。

下文中的 `experiments/` 路径标识训练与转换时使用的脚本。发行包和公开源码包含运行所需的权重，不附实验记录、训练素材或训练环境。

## 本地播放补判模型

`models/playback-svm.mjs` 由本项目的 `experiments/train.py` 生成，使用 [HaGRID](https://openaccess.thecvf.com/content/WACV2024/html/Kapitanov_HaGRID_--_HAnd_Gesture_Recognition_Image_Dataset_WACV_2024_paper.html)（Alexander Kapitanov 等）经 [Christian Mills 发布的 384p 子集](https://huggingface.co/datasets/cj-mills/hagrid-sample-30k-384p/tree/40b00da827c57b98efb5bc73f5abf49307c713d4)中五类各 100 张标注手势图训练。图像经裁剪、缩放、提取 HOG 后用于训练线性 SVM。子集页面标注 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)。扩展仅包含分类权重，不包含训练照片。

## 四向指向复核

`models/point-mlp.mjs` 包含本地训练的 42→48→5 关键点分类器，来自 experiments/train_heads.py 与 experiments/build_point.py。使用 RWTH 德语指拼库的第一机位及 Jester 开发组的标注帧，不包含视频、照片或图像模型权重。方向标签按镜像预览定义。详见 [RWTH 数据库](http://www-i6.informatik.rwth-aachen.de/aslr/fingerspelling.php) 和 [Jester 数据集](https://www.qualcomm.com/developer/software/jester-dataset)。
P. Dreuw, T. Deselaers, D. Keysers, H. Ney. Modeling Image Variability in Appearance-Based Gesture Recognition. ECCV-SMVP, Graz, 2006, pp. 7–18.

## 五类辅助操作

`models/aux-mlp.mjs` 使用本地训练的 42→64→6 网络。输入为 21 个手部关键点的归一化横纵坐标。输出依次为点赞、握拳、比 V、拇指向下、张掌和其他。训练样本来自 RWTH German Fingerspelling Database 两个机位及 Jester 视频，使用自动手框筛选。分组与训练参数见三模型五类增强实验包的 results/cases.csv、experiments/aux_data.py 和 experiments/aux_heads.py。权重由 experiments/build_aux.py 导出。该分类器不需要 Python 或网络。

## 0.7.8 手框定位和关键点复查

- `models/roi.onnx` 由上轮六类 YOLOv10n 的 best.pt 导出。训练使用 ultralytics 8.3.170，脚本为 experiments/aux_yolo.py、experiments/roi_export.py。保留得分最高的单个检测框。附上游软件包中的 [AGPL-3.0 文本](vendor/YOLO-LICENSE.md)。训练来源和划分见五类增强实验包。
- `models/roi-landmarks.onnx` 由本项目原始 gesture_recognizer.task 中的 hand_landmarks_detector.tflite 转换，调整了张量布局和数值存储方式，未重新训练。转换与数值核验见 experiments/roi_landmarks.py。原始任务文件保持不变。
- [ONNX Runtime Web 1.22.0](https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.22.0.tgz) 使用该包 dist 内的 ort.wasm.min.mjs 以及 ort-wasm-simd-threaded.mjs 和同名 wasm。附 [MIT 许可](vendor/ONNX-LICENSE.md)。模型和执行环境全部随包提供。
