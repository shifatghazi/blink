"use client";

import { useEffect, useMemo, useState } from "react";
import Camera from "@/components/Camera";
import { sendSnap } from "@/lib/client";

type Step = { kind: "camera" } | { kind: "compose"; photo: Blob } | { kind: "shared"; link: string };

const VIEW_SECONDS = [3, 5, 10];
const EXPIRY = [
  { label: "1 hour", seconds: 3600 },
  { label: "24 hours", seconds: 86400 },
  { label: "7 days", seconds: 604800 },
];

export default function Home() {
  const [step, setStep] = useState<Step>({ kind: "camera" });

  if (step.kind === "camera") {
    return <Camera onCapture={(photo) => setStep({ kind: "compose", photo })} />;
  }
  if (step.kind === "compose") {
    return (
      <Compose
        photo={step.photo}
        onCancel={() => setStep({ kind: "camera" })}
        onSent={(link) => setStep({ kind: "shared", link })}
      />
    );
  }
  return <Shared link={step.link} onDone={() => setStep({ kind: "camera" })} />;
}

function Compose({
  photo,
  onCancel,
  onSent,
}: {
  photo: Blob;
  onCancel: () => void;
  onSent: (link: string) => void;
}) {
  const url = useMemo(() => URL.createObjectURL(photo), [photo]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  const [caption, setCaption] = useState("");
  const [seconds, setSeconds] = useState(5);
  const [expiry, setExpiry] = useState(86400);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const trimmed = caption.trim();
      onSent(await sendSnap(photo, { seconds, ...(trimmed ? { caption: trimmed } : {}) }, expiry));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      setBusy(false);
    }
  };

  return (
    <div className="stage">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt="Your snap" className="viewport" />
      {caption.trim() && <div className="caption">{caption}</div>}

      <div className="topbar">
        <button className="icon-btn" onClick={onCancel} aria-label="Retake" disabled={busy}>
          ✕
        </button>
      </div>

      <div className="sheet">
        <input
          className="caption-input"
          placeholder="Add a caption…"
          maxLength={80}
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
        />
        <div className="option-row">
          <span>Viewable for</span>
          <div className="segmented">
            {VIEW_SECONDS.map((s) => (
              <button key={s} className={s === seconds ? "on" : ""} onClick={() => setSeconds(s)}>
                {s}s
              </button>
            ))}
          </div>
        </div>
        <div className="option-row">
          <span>Link expires in</span>
          <div className="segmented">
            {EXPIRY.map((e) => (
              <button key={e.seconds} className={e.seconds === expiry ? "on" : ""} onClick={() => setExpiry(e.seconds)}>
                {e.label}
              </button>
            ))}
          </div>
        </div>
        {error && <p className="error">{error}</p>}
        <button className="btn primary wide" onClick={send} disabled={busy}>
          {busy ? "Encrypting…" : "Encrypt & get link"}
        </button>
        <p className="fineprint">Encrypted on this device. The server never sees your photo or the key.</p>
      </div>
    </div>
  );
}

function Shared({ link, onDone }: { link: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const canShare = typeof navigator !== "undefined" && "share" in navigator;

  const copy = async () => {
    await navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="stage centered">
      <div className="card">
        <div className="big-icon">✓</div>
        <h1>Your snap is ready</h1>
        <p className="muted">It can be opened once. After that, it&apos;s gone for good.</p>
        <div className="link-box">{link}</div>
        <div className="row">
          <button className="btn primary" onClick={copy}>
            {copied ? "Copied!" : "Copy link"}
          </button>
          {canShare && (
            <button className="btn" onClick={() => navigator.share({ url: link }).catch(() => {})}>
              Share…
            </button>
          )}
        </div>
        <button className="btn ghost" onClick={onDone}>
          Take another
        </button>
      </div>
    </div>
  );
}
