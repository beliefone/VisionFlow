# 第三方资源记录

- [@mediapipe/tasks-vision 0.10.35](https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-0.10.35.tgz)，使用 npm 发布包的 vision_bundle.mjs、wasm 和 package.json，下载时对照 npm 的 dist.integrity 校验 SHA-512。运行库按 Apache-2.0 发布，许可文本见 [vendor/LICENSE](vendor/LICENSE)。
- [MediaPipe canonical face model](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/modules/face_geometry/data/canonical_face_model.obj)，来自 Google MediaPipe 仓库。mesh.json 仅保留顶点和三角面索引，顶点坐标保留三位小数，用于待机示意图。
- [Face Landmarker float16 v1](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task)，模型 SHA-256 为 `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff`。参阅 [模型说明](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker) 和 [表情系数模型卡](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Blendshape%20V2.pdf)。
- [Gesture Recognizer float16 v1](https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task)，模型 SHA-256 为 `97952348cf6a6a4915c2ea1496b4b37ebabc50cbbf80571435643c455f2b0482`。参阅 [模型说明](https://ai.google.dev/edge/mediapipe/solutions/vision/gesture_recognizer)。
- 可选样例  [portrait.jpg](https://storage.googleapis.com/mediapipe-assets/portrait.jpg) 和 [thumb_up.jpg](https://storage.googleapis.com/mediapipe-assets/thumb_up.jpg) 是 MediaPipe 测试素材，只用于本地功能验证。仓库和插件包不包含照片，开发者可用 prepare_tests.py 单独获取。

## 上游许可说明

MediaPipe 由 The MediaPipe Authors 提供。本项目附带未修改的模型文件及运行库。待机网格由原模型转换生成，处理方式见上文。参阅 [MediaPipe 维护者对代码和模型许可的说明](https://github.com/google-ai-edge/mediapipe/issues/6355)、[Face Landmarker 说明](https://github.com/google-ai-edge/mediapipe-samples/issues/407) 和 [Apache 2.0 许可文本](vendor/LICENSE)。这些说明仅针对上游资源。
