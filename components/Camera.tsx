"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import { loadFaceTracker, type Landmarks } from "@/lib/faceTracker";
import { LENSES, smoothFaces } from "@/lib/lenses";

const MAX_DIMENSION = 1280; // cap the canvas so phones stay smooth and snaps stay small
const DETECT_INTERVAL_MS = 33; // run the face model at most ~30 times per second

type Status = "starting" | "live" | "blocked" | "unsupported";
type TrackerState = "idle" | "loading" | "ready" | "failed";

interface Props {
  onCapture: (photo: Blob) => void;
}

export default function Camera({ onCapture }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [status, setStatus] = useState<Status>("starting");
  const [lensIndex, setLensIndex] = useState(0);
  const [tracker, setTracker] = useState<TrackerState>("idle");
  const [fps, setFps] = useState(0);
  const [flash, setFlash] = useState(false);
  const [uploaded, setUploaded] = useState<HTMLImageElement | null>(null);

  // The render loop reads these refs so it never needs to restart.
  const lensRef = useRef(LENSES[0]);
  const trackerRef = useRef<FaceLandmarker | null>(null);
  const facesRef = useRef<Landmarks[] | null>(null);
  const mirrorRef = useRef(true);
  const uploadedRef = useRef<HTMLImageElement | null>(null);
  const uploadedDetectedRef = useRef(false);

  const lens = LENSES[lensIndex];
  lensRef.current = lens;
  mirrorRef.current = facing === "user" && !uploaded;
  uploadedRef.current = uploaded;

  // ---- camera stream -------------------------------------------------------
  useEffect(() => {
    if (uploaded) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("unsupported");
      return;
    }
    let stream: MediaStream | null = null;
    let cancelled = false;
    setStatus("starting");
    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      })
      .then(async (s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        const video = videoRef.current!;
        video.srcObject = s;
        await video.play().catch(() => {});
        setStatus("live");
      })
      .catch(() => !cancelled && setStatus("blocked"));
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [facing, uploaded]);

  // ---- load the face model only when a face lens is chosen -----------------
  useEffect(() => {
    if (!lens.needsFace || tracker !== "idle") return;
    setTracker("loading");
    loadFaceTracker()
      .then((t) => {
        trackerRef.current = t;
        setTracker("ready");
      })
      .catch((err) => {
        console.error("Face tracker failed to load", err);
        setTracker("failed");
      });
  }, [lens.needsFace, tracker]);

  // ---- render loop ---------------------------------------------------------
  useEffect(() => {
    let raf = 0;
    let lastDetect = 0;
    let lastVideoTime = -1;
    let frames = 0;
    let fpsWindowStart = performance.now();

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const canvas = canvasRef.current;
      const video = videoRef.current;
      if (!canvas || !video) return;

      const img = uploadedRef.current;
      const src: HTMLVideoElement | HTMLImageElement = img ?? video;
      const sw = img ? img.naturalWidth : video.videoWidth;
      const sh = img ? img.naturalHeight : video.videoHeight;
      if (!sw || !sh) return;

      const scale = Math.min(1, MAX_DIMENSION / Math.max(sw, sh));
      const w = Math.round(sw * scale);
      const h = Math.round(sh * scale);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const current = lensRef.current;
      const model = trackerRef.current;

      // Face detection is throttled and decoupled from drawing: overlays always
      // use the latest smoothed landmarks, so rendering never waits on the model.
      if (current.needsFace && model) {
        const fresh = img ? !uploadedDetectedRef.current : video.currentTime !== lastVideoTime;
        if (fresh && now - lastDetect >= DETECT_INTERVAL_MS) {
          try {
            const result = model.detectForVideo(src, now);
            facesRef.current = smoothFaces(facesRef.current, result.faceLandmarks);
            uploadedDetectedRef.current = true;
          } catch (e) {
            console.warn("detect failed", e);
          }
          lastDetect = now;
          lastVideoTime = video.currentTime;
        }
      }

      ctx.save();
      if (mirrorRef.current) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }
      ctx.filter = current.colorFilter ?? "none";
      ctx.drawImage(src, 0, 0, w, h);
      ctx.filter = "none";
      if (current.draw && facesRef.current?.length) {
        current.draw(ctx, facesRef.current, w, h, now);
      }
      ctx.restore();

      frames++;
      if (now - fpsWindowStart >= 500) {
        setFps(Math.round((frames * 1000) / (now - fpsWindowStart)));
        frames = 0;
        fpsWindowStart = now;
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // ---- actions -------------------------------------------------------------
  const capture = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !canvas.width) return;
    setFlash(true);
    setTimeout(() => setFlash(false), 180);
    canvas.toBlob((blob) => blob && onCapture(blob), "image/jpeg", 0.85);
  }, [onCapture]);

  const pickFile = (file: File | undefined) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      uploadedDetectedRef.current = false;
      facesRef.current = null;
      setUploaded(img);
      setStatus("live");
    };
    img.src = url;
  };

  const backToCamera = () => {
    if (uploaded) URL.revokeObjectURL(uploaded.src);
    facesRef.current = null;
    setUploaded(null);
  };

  const selectLens = (i: number) => {
    facesRef.current = null;
    uploadedDetectedRef.current = false;
    setLensIndex(i);
  };

  // ---- UI ------------------------------------------------------------------
  return (
    <div className="stage">
      <video ref={videoRef} playsInline muted className="hidden-video" />
      <canvas ref={canvasRef} className="viewport" aria-label="Camera preview" />
      {flash && <div className="flash" />}

      <div className="topbar">
        <span className="brand">blink</span>
        <div className="topbar-actions">
          <span className="pill" title="Frames rendered per second">
            {fps} fps
          </span>
          {uploaded ? (
            <button className="icon-btn" onClick={backToCamera} aria-label="Back to camera">
              ⟲
            </button>
          ) : (
            <button
              className="icon-btn"
              onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))}
              aria-label="Switch camera"
            >
              ⇄
            </button>
          )}
        </div>
      </div>

      {status !== "live" && (
        <div className="center-card">
          {status === "starting" && <p>Starting camera…</p>}
          {(status === "blocked" || status === "unsupported") && (
            <>
              <p>
                {status === "blocked"
                  ? "Camera access was blocked. Allow it in your browser settings, or use a photo instead."
                  : "This browser can't open the camera. You can use a photo instead."}
              </p>
              <button className="btn" onClick={() => fileRef.current?.click()}>
                Choose a photo
              </button>
            </>
          )}
        </div>
      )}

      {lens.needsFace && tracker === "loading" && <div className="toast">Loading face tracking…</div>}
      {lens.needsFace && tracker === "failed" && (
        <div className="toast">Face tracking isn&apos;t available on this device.</div>
      )}

      <div className="bottombar">
        <div className="lens-strip" role="listbox" aria-label="Lenses">
          {LENSES.map((l, i) => (
            <button
              key={l.id}
              role="option"
              aria-selected={i === lensIndex}
              className={`lens ${i === lensIndex ? "active" : ""}`}
              onClick={() => selectLens(i)}
            >
              <span className="lens-icon">{l.icon}</span>
              <span className="lens-name">{l.name}</span>
            </button>
          ))}
        </div>
        <div className="shutter-row">
          <button className="icon-btn" onClick={() => fileRef.current?.click()} aria-label="Use a photo">
            ▣
          </button>
          <button className="shutter" onClick={capture} disabled={status !== "live"} aria-label="Take snap" />
          <span className="icon-btn placeholder" />
        </div>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          pickFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}
