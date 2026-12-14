"use client";
/**
 * Lazily loads MediaPipe's Face Landmarker (478-point face mesh) in the browser.
 *
 * The WASM runtime is self-hosted from /mediapipe (copied out of node_modules by
 * scripts/copy-mediapipe.mjs), so its version always matches the JS package.
 * The model file is fetched from Google's model bucket.
 */
import type { FaceLandmarker, NormalizedLandmark } from "@mediapipe/tasks-vision";

export type Landmarks = NormalizedLandmark[];

const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

let loading: Promise<FaceLandmarker> | null = null;

export function loadFaceTracker(): Promise<FaceLandmarker> {
  if (!loading) {
    loading = (async () => {
      const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
      const fileset = await FilesetResolver.forVisionTasks("/mediapipe");
      const make = (delegate: "GPU" | "CPU") =>
        FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate },
          runningMode: "VIDEO",
          numFaces: 2,
        });
      try {
        return await make("GPU");
      } catch {
        return await make("CPU"); // some phones/browsers lack WebGL2 support for the GPU path
      }
    })();
    loading.catch(() => {
      loading = null; // allow a retry later
    });
  }
  return loading;
}
