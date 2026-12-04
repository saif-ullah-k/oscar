"use client";

/**
 * Reading the MUAC tape with the camera.
 *
 * The rule this component exists to enforce: IT NEVER GUESSES. A MUAC of 11.4
 * enrols a child in severe-acute-malnutrition care and 11.6 does not, so a
 * blurry photo must not become a number. Three honest outcomes only:
 *
 *   1. The on-device reader is confident -> she confirms it (source "ocr",
 *      confidence kept for the supervisor record).
 *   2. The reader is unsure, or there is no reader on this build -> she reads
 *      the tape herself by voice or keypad, and the PHOTO IS STILL ATTACHED
 *      so the supervisor can check her against it.
 *   3. She cannot read it either -> the visit is marked DEFERRED with the
 *      photo, and the cloud re-reads it on sync (SyncResponse.resolved).
 *
 * `readNumber` is injected rather than imported, so the OCR implementation
 * can land later without touching this file.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReadingSource } from "@/lib/types";
import { s } from "@/lib/i18n";
import type { VoiceController } from "@/lib/useVoiceFlow";
import { useLang } from "./LangProvider";
import { NumberConfirm, type NumberCandidate } from "./NumberConfirm";

/** Below this we refuse to present the reading as the camera's answer. */
const CONFIDENT = 0.8;

export interface TapeReaderProps {
  voice: VoiceController;
  /** Reading.unit, e.g. "cm". */
  unit: string;
  /** Spoken prompt from FLOWS[kind].requires. */
  prompt: string;
  /** Reading key, e.g. "muac_cm" — recorded in the deferral reason. */
  readingKey: string;
  min?: number;
  max?: number;
  /** Optional on-device reader. Absent means "no OCR on this build". */
  readNumber?: (blob: Blob) => Promise<{ value: number; confidence: number } | null>;
  /** Persists the evidence photo and returns its id. */
  savePhoto: (blob: Blob) => Promise<string | null>;
  onReading: (r: {
    value: number;
    source: ReadingSource;
    confidence?: number;
    photoId?: string;
  }) => void;
  onDefer: (reason: string, photoId?: string) => void;
}

type Phase = "camera" | "working" | "candidate" | "manual" | "denied";

export function TapeReader({
  voice,
  unit,
  prompt,
  readingKey,
  min,
  max,
  readNumber,
  savePhoto,
  onReading,
  onDefer,
}: TapeReaderProps) {
  const { lang } = useLang();
  const [phase, setPhase] = useState<Phase>("camera");
  const [candidate, setCandidate] = useState<NumberCandidate | null>(null);
  const [photoId, setPhotoId] = useState<string | null>(null);
  const [frame, setFrame] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frameUrl = useRef<string | null>(null);
  const alive = useRef(true);
  const spoken = useRef(false);

  /* ------------------------------------------------------------------ */
  /* Camera lifecycle                                                    */
  /* ------------------------------------------------------------------ */

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        /* ignore */
      }
    });
    streamRef.current = null;
  }, []);

  const openCamera = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } },
        audio: false,
      });
      if (!alive.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      // The <video> may not be mounted yet on a retake; the effect below
      // attaches the stream as soon as it is.
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
    } catch {
      // No camera, or permission refused. Not an error she needs to solve —
      // she reads the tape herself, which she can already do.
      if (alive.current) setPhase("denied");
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void openCamera();
    return () => {
      alive.current = false;
      stopCamera();
      if (frameUrl.current) URL.revokeObjectURL(frameUrl.current);
    };
  }, [openCamera, stopCamera]);

  // Attach whatever stream we hold whenever the preview is on screen.
  useEffect(() => {
    if (phase !== "camera") return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream || video.srcObject === stream) return;
    video.srcObject = stream;
    void video.play().catch(() => {});
  }, [phase]);

  // Say what to do, once.
  useEffect(() => {
    if (spoken.current) return;
    spoken.current = true;
    void voice.speak(`${prompt}۔ ${s("tapeHelp", lang)}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ------------------------------------------------------------------ */
  /* Capture                                                             */
  /* ------------------------------------------------------------------ */

  const capture = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    setPhase("working");

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setPhase("manual");
      return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/jpeg", 0.9),
    );
    if (!blob) {
      setPhase("manual");
      return;
    }

    // Freeze the frame on screen so she can see what was photographed.
    if (frameUrl.current) URL.revokeObjectURL(frameUrl.current);
    frameUrl.current = URL.createObjectURL(blob);
    setFrame(frameUrl.current);
    stopCamera();

    // The photo is evidence whatever happens next, so store it first.
    const id = await savePhoto(blob);
    if (!alive.current) return;
    setPhotoId(id);

    if (!readNumber) {
      // No reader on this build: she reads the tape, the photo backs her up.
      setPhase("manual");
      return;
    }

    let read: { value: number; confidence: number } | null = null;
    try {
      read = await readNumber(blob);
    } catch {
      read = null;
    }
    if (!alive.current) return;

    if (read) {
      // Shown for confirmation either way, but a reading under CONFIDENT is
      // flagged as unsure by NumberConfirm so she knows to check the tape
      // rather than tap through it.
      setCandidate({
        value: read.value,
        source: "ocr",
        confidence: read.confidence,
        photoId: id ?? undefined,
      });
      setPhase("candidate");
      return;
    }

    // Nothing legible. She reads it, or it is deferred — never estimated.
    setPhase("manual");
  };

  const retake = () => {
    setCandidate(null);
    setFrame(null);
    if (frameUrl.current) {
      URL.revokeObjectURL(frameUrl.current);
      frameUrl.current = null;
    }
    setPhase("camera");
    void openCamera();
  };

  const defer = () => {
    void voice.speak(`${s("tapeDeferredTitle", lang)}۔ ${s("tapeDeferredBody", lang)}`);
    onDefer(`${readingKey}: ${s("tapeNotClear", lang)} — ${s("tapeDeferredBody", lang)}`, photoId ?? undefined);
  };

  /* ------------------------------------------------------------------ */
  /* Views                                                               */
  /* ------------------------------------------------------------------ */

  const notClearButton = (
    <button
      type="button"
      onClick={defer}
      className="tap font-bold"
      style={{
        minHeight: 76,
        fontSize: "1.25rem",
        background: "var(--color-offline-wash)",
        borderColor: "var(--color-offline)",
        color: "var(--color-offline)",
      }}
    >
      <span aria-hidden="true" style={{ fontSize: 28 }}>
        🚫
      </span>
      {s("tapeNotClear", lang)}
    </button>
  );

  const retakeButton = (
    <button
      type="button"
      onClick={retake}
      className="tap tap-ghost font-bold"
      style={{ minHeight: 76, fontSize: "1.25rem" }}
    >
      <span aria-hidden="true" style={{ fontSize: 28 }}>
        🔁
      </span>
      {s("tapeRetake", lang)}
    </button>
  );

  if (phase === "denied") {
    return (
      <section className="flex flex-col gap-5">
        <div
          className="card flex items-center gap-3"
          style={{ background: "var(--color-offline-wash)", borderColor: "var(--color-offline)" }}
        >
          <span aria-hidden="true" style={{ fontSize: 40 }}>
            📷
          </span>
          <div>
            <p className="font-bold" style={{ fontSize: "1.375rem", color: "var(--color-offline)" }}>
              {s("cameraDenied", lang)}
            </p>
            <p style={{ fontSize: "1.0625rem" }}>{s("cameraFallback", lang)}</p>
          </div>
        </div>

        <NumberConfirm
          prompt={prompt}
          unit={unit}
          voice={voice}
          min={min}
          max={max}
          onConfirm={(c) => onReading({ value: c.value, source: c.source, photoId: undefined })}
        />
      </section>
    );
  }

  if (phase === "candidate" && candidate) {
    return (
      <section className="flex flex-col gap-4">
        {frame ? <FrozenFrame src={frame} /> : null}
        <NumberConfirm
          prompt={prompt}
          unit={unit}
          voice={voice}
          min={min}
          max={max}
          candidate={candidate}
          lowConfidenceBelow={CONFIDENT}
          rejectLabel={s("tapeSayInstead", lang)}
          onReject={() => {
            setCandidate(null);
            setPhase("manual");
          }}
          onConfirm={(c) =>
            onReading({
              value: c.value,
              source: c.source,
              confidence: c.confidence,
              photoId: photoId ?? undefined,
            })
          }
        />
        {retakeButton}
        {notClearButton}
      </section>
    );
  }

  if (phase === "manual") {
    return (
      <section className="flex flex-col gap-4">
        {frame ? <FrozenFrame src={frame} /> : null}
        {photoId ? (
          <p
            className="font-bold"
            style={{ fontSize: "1.0625rem", color: "var(--color-treat)" }}
          >
            ✓ {s("tapeSaved", lang)}
          </p>
        ) : null}

        <NumberConfirm
          prompt={`${prompt} ${s("tapeSayInstead", lang)}`}
          unit={unit}
          voice={voice}
          min={min}
          max={max}
          onConfirm={(c) =>
            onReading({ value: c.value, source: c.source, photoId: photoId ?? undefined })
          }
        />

        {retakeButton}
        {notClearButton}
      </section>
    );
  }

  /* camera / working */
  return (
    <section className="flex flex-col gap-4">
      <h2 className="font-bold" style={{ fontSize: "1.75rem" }}>
        {s("tapeTitle", lang)}
      </h2>

      <div
        className="relative overflow-hidden"
        style={{
          borderRadius: 24,
          border: "4px solid var(--color-ink)",
          background: "#000",
          aspectRatio: "3 / 4",
        }}
      >
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />

        {/* Framing guide: a landscape window the width of a MUAC tape, with
            corner brackets and a centre line to line the window up on. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <div
            style={{
              position: "absolute",
              inset: "36% 8%",
              border: "5px solid #ffd400",
              borderRadius: 14,
              boxShadow: "0 0 0 9999px rgba(0,0,0,0.45)",
            }}
          >
            <div
              style={{
                position: "absolute",
                top: "50%",
                left: 0,
                right: 0,
                height: 3,
                background: "#ffd400",
                opacity: 0.85,
              }}
            />
          </div>
          <p
            style={{
              position: "absolute",
              bottom: 14,
              left: 0,
              right: 0,
              textAlign: "center",
              color: "#fff",
              fontWeight: 700,
              fontSize: "1.25rem",
              textShadow: "0 2px 6px rgba(0,0,0,0.9)",
            }}
          >
            {s("tapeHelp", lang)}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={() => void capture()}
        disabled={phase === "working"}
        className="tap tap-primary font-bold"
        style={{ minHeight: 112, opacity: phase === "working" ? 0.6 : 1 }}
      >
        <span aria-hidden="true" style={{ fontSize: 42 }}>
          {phase === "working" ? "⏳" : "📷"}
        </span>
        {phase === "working" ? s("tapeReading", lang) : s("tapeCapture", lang)}
      </button>

      {/* She can always skip the camera entirely and read the tape herself. */}
      <button
        type="button"
        onClick={() => {
          stopCamera();
          setPhase("manual");
        }}
        className="tap tap-ghost font-bold"
        style={{ minHeight: 76, fontSize: "1.25rem" }}
      >
        <span aria-hidden="true" style={{ fontSize: 28 }}>
          🗣
        </span>
        {s("tapeSayInstead", lang)}
      </button>
    </section>
  );
}

function FrozenFrame({ src }: { src: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      style={{
        width: "100%",
        maxHeight: 220,
        objectFit: "cover",
        borderRadius: 20,
        border: "4px solid var(--color-ink)",
      }}
    />
  );
}
