# MediaPipe Tasks Vision (vendored)

Served from our own host because the CSP allows no CDN. Used only by the driver's "Ganti Foto Profil" screen.

- `vision_bundle.mjs`, `wasm/vision_wasm_internal.{js,wasm}`: `@mediapipe/tasks-vision` 0.10.21 (Apache-2.0, https://github.com/google-ai-edge/mediapipe). Only the WebAssembly SIMD build is shipped; phones without SIMD get a "HP belum mendukung" message.
- `face_detector.tflite`: MediaPipe BlazeFace short-range model (Apache-2.0), from `storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/`.
- `selfie_segmenter.tflite`: MediaPipe selfie segmentation model (Apache-2.0), from `storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/`.

To upgrade: `npm pack @mediapipe/tasks-vision@<version>`, copy `vision_bundle.mjs` and `wasm/vision_wasm_internal.*`, then re-run the browser check in `docs/`/the PR notes. The jacket template `public/brand/jaket-template.png` was cut from the Owner's reference photo.
