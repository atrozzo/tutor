"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { buttonClass } from "@/components/ui";

type MicState = "idle" | "asking" | "working" | "denied" | "unavailable" | "error";

const subscribe = () => () => {};
function useClientValue<T>(get: () => T, server: T): T {
  return useSyncExternalStore(subscribe, get, () => server);
}

/** Secure-context and microphone check for the device check page. */
export function DeviceCheck() {
  const secure = useClientValue(() => window.isSecureContext, null);
  const origin = useClientValue(() => window.location.origin, "");
  const hasMic = useClientValue(() => !!navigator.mediaDevices?.getUserMedia, null);
  const [mic, setMic] = useState<MicState>("idle");
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState(false);
  const stopRef = useRef<() => void>(() => {});

  useEffect(() => () => stopRef.current(), []);

  async function testMic() {
    stopRef.current();
    setHeard(false);
    setLevel(0);
    if (!navigator.mediaDevices?.getUserMedia) {
      setMic("unavailable");
      return;
    }
    setMic("asking");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      let frame = 0;
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
        const value = Math.min(1, peak / 64);
        setLevel(value);
        if (value > 0.15) setHeard(true);
        frame = requestAnimationFrame(tick);
      };
      tick();
      const timer = setTimeout(() => stopRef.current(), 10_000);
      stopRef.current = () => {
        cancelAnimationFrame(frame);
        clearTimeout(timer);
        stream.getTracks().forEach((t) => t.stop());
        void ctx.close();
        setLevel(0);
        stopRef.current = () => {};
      };
      setMic("working");
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      setMic(name === "NotAllowedError" || name === "SecurityError" ? "denied" : name === "NotFoundError" ? "unavailable" : "error");
    }
  }

  return (
    <div className="space-y-5">
      <section aria-label="Connection" className="space-y-1 rounded-xl border border-black/15 dark:border-white/20 px-4 py-3">
        <p className="font-medium">Secure connection</p>
        {secure === null ? (
          <p className="opacity-70">Checking…</p>
        ) : secure ? (
          <p role="status" className="text-green-700 dark:text-green-400">
            ✓ Secure (HTTPS): {origin}
          </p>
        ) : (
          <p role="status" className="text-amber-700 dark:text-amber-400">
            ✗ Not secure: {origin}. The microphone only works over HTTPS. Open the tutor at its https://….ts.net address (see
            docs/DEPLOY.md).
          </p>
        )}
      </section>

      <section aria-label="Microphone" className="space-y-3 rounded-xl border border-black/15 dark:border-white/20 px-4 py-3">
        <p className="font-medium">Microphone</p>
        <button type="button" onClick={testMic} disabled={hasMic === null || mic === "asking"} className={buttonClass}>
          {mic === "working" ? "Test again" : "Test the microphone"}
        </button>
        {mic === "asking" && <p>Allow the microphone when the browser asks.</p>}
        {mic === "working" && (
          <div className="space-y-2">
            <p role="status" className="text-green-700 dark:text-green-400">
              ✓ Microphone allowed. Say something: the bar moves when it hears you.
            </p>
            <div
              role="meter"
              aria-label="Microphone level"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(level * 100)}
              className="h-3 overflow-hidden rounded-full bg-black/10 dark:bg-white/15"
            >
              <div className="h-full bg-green-600" style={{ width: `${level * 100}%` }} />
            </div>
            {heard && <p>✓ Heard you.</p>}
          </div>
        )}
        {mic === "denied" && (
          <p role="alert">
            The microphone is blocked. Allow it for this site in the browser settings (on iPad/iPhone: Settings › Safari › Microphone), then
            try again.
          </p>
        )}
        {mic === "unavailable" && (
          <p role="alert">{secure === false ? "The microphone needs a secure (HTTPS) connection." : "No microphone was found on this device."}</p>
        )}
        {mic === "error" && <p role="alert">The microphone couldn&apos;t be started. Close other apps using it and try again.</p>}
      </section>

      <Link href="/" className="inline-block underline">
        ← Back to the tutor
      </Link>
    </div>
  );
}
