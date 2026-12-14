"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { GoneError, isAvailable, openSnap } from "@/lib/client";

type State =
  | { kind: "checking" }
  | { kind: "no-key" }
  | { kind: "ready" }
  | { kind: "opening" }
  | { kind: "viewing"; bitmap: ImageBitmap; seconds: number; caption?: string }
  | { kind: "gone"; reason: "viewed" | "missing" }
  | { kind: "error"; message: string };

function readKey(): string | null {
  const params = new URLSearchParams(window.location.hash.slice(1));
  return params.get("k");
}

export default function Viewer({ id }: { id: string }) {
  const [state, setState] = useState<State>({ kind: "checking" });
  const keyRef = useRef<string | null>(null);

  useEffect(() => {
    keyRef.current = readKey();
    if (!keyRef.current) {
      setState({ kind: "no-key" });
      return;
    }
    isAvailable(id)
      .then((ok) => setState(ok ? { kind: "ready" } : { kind: "gone", reason: "missing" }))
      .catch(() => setState({ kind: "error", message: "Couldn't reach the server." }));
  }, [id]);

  const open = async () => {
    const key = keyRef.current;
    if (!key) return;
    setState({ kind: "opening" });
    try {
      const snap = await openSnap(id, key);
      const bitmap = await createImageBitmap(new Blob([snap.image as BlobPart], { type: snap.header.mime }));
      snap.image.fill(0);
      // The snap is gone from the server; drop the key from the address bar and history too.
      history.replaceState(null, "", window.location.pathname);
      keyRef.current = null;
      setState({ kind: "viewing", bitmap, seconds: snap.header.seconds, caption: snap.header.caption });
    } catch (e) {
      if (e instanceof GoneError) setState({ kind: "gone", reason: "missing" });
      else setState({ kind: "error", message: e instanceof Error ? e.message : "Something went wrong." });
    }
  };

  const finish = useCallback(() => setState({ kind: "gone", reason: "viewed" }), []);

  if (state.kind === "viewing") {
    return <Showing bitmap={state.bitmap} seconds={state.seconds} caption={state.caption} onEnd={finish} />;
  }

  return (
    <div className="stage centered">
      <div className="card">
        {state.kind === "checking" && <p className="muted">Checking…</p>}

        {state.kind === "ready" && (
          <>
            <div className="big-icon pulse">✦</div>
            <h1>You got a snap</h1>
            <p className="muted">It can be viewed once, for a few seconds. Make sure you&apos;re ready.</p>
            <button className="btn primary wide" onClick={open}>
              Tap to view
            </button>
          </>
        )}

        {state.kind === "opening" && <p className="muted">Decrypting on your device…</p>}

        {state.kind === "gone" && (
          <>
            <div className="big-icon">∅</div>
            <h1>{state.reason === "viewed" ? "That's it, it's gone" : "This snap is gone"}</h1>
            <p className="muted">
              {state.reason === "viewed"
                ? "It has been deleted from the server and this device."
                : "It was already opened, or the link expired."}
            </p>
            <a className="btn primary wide" href="/">
              Send one back
            </a>
          </>
        )}

        {state.kind === "no-key" && (
          <>
            <div className="big-icon">⚿</div>
            <h1>This link is incomplete</h1>
            <p className="muted">
              The decryption key after the <code>#</code> is missing. Ask the sender to share the full link.
            </p>
          </>
        )}

        {state.kind === "error" && (
          <>
            <div className="big-icon">!</div>
            <h1>Something went wrong</h1>
            <p className="muted">{state.message}</p>
          </>
        )}
      </div>
    </div>
  );
}

function Showing({
  bitmap,
  seconds,
  caption,
  onEnd,
}: {
  bitmap: ImageBitmap;
  seconds: number;
  caption?: string;
  onEnd: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [left, setLeft] = useState(1); // fraction of time remaining

  useEffect(() => {
    const canvas = canvasRef.current!;
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);

    const start = performance.now();
    let raf = 0;
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      cancelAnimationFrame(raf);
      canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
      canvas.width = 0;
      bitmap.close();
      onEnd();
    };
    const tick = (now: number) => {
      const remaining = 1 - (now - start) / (seconds * 1000);
      if (remaining <= 0) return end();
      setLeft(remaining);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    // Switching apps or tabs ends the view immediately.
    const onHide = () => document.visibilityState === "hidden" && end();
    document.addEventListener("visibilitychange", onHide);
    return () => {
      // Only stop timers here: React may re-run this effect (StrictMode), and
      // the snap should end on its timer or when the page is hidden.
      ended = true;
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [bitmap, seconds, onEnd]);

  const r = 16;
  const circumference = 2 * Math.PI * r;
  return (
    <div className="stage" onContextMenu={(e) => e.preventDefault()}>
      <canvas ref={canvasRef} className="viewport contain" />
      {caption && <div className="caption">{caption}</div>}
      <div className="topbar">
        <span className="brand">blink</span>
        <svg width="40" height="40" viewBox="0 0 40 40" aria-label={`${Math.ceil(left * seconds)} seconds left`}>
          <circle cx="20" cy="20" r={r} fill="rgba(0,0,0,.45)" stroke="rgba(255,255,255,.25)" strokeWidth="3" />
          <circle
            cx="20"
            cy="20"
            r={r}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - left)}
            transform="rotate(-90 20 20)"
          />
          <text x="20" y="24.5" textAnchor="middle" fontSize="12" fontWeight="700" fill="#fff">
            {Math.ceil(left * seconds)}
          </text>
        </svg>
      </div>
    </div>
  );
}
