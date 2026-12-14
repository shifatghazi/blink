// Copies MediaPipe's WASM runtime into public/ so the app serves it itself.
// Runs automatically after `npm install` (see "postinstall" in package.json).
import { cp, mkdir } from "node:fs/promises";

const src = new URL("../node_modules/@mediapipe/tasks-vision/wasm/", import.meta.url);
const dest = new URL("../public/mediapipe/", import.meta.url);

await mkdir(dest, { recursive: true });
await cp(src, dest, { recursive: true });
console.log("Copied MediaPipe WASM to public/mediapipe");
