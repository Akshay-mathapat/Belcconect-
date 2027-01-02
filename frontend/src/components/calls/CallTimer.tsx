"use client";

import { useState, useEffect, useRef } from "react";

interface CallTimerProps {
  startTime?: number | string | Date;
}

function resolveStartMs(startTime?: number | string | Date): number {
  if (typeof startTime === "number" && Number.isFinite(startTime) && startTime > 0) {
    return startTime;
  }
  if (startTime instanceof Date && Number.isFinite(startTime.getTime())) {
    return startTime.getTime();
  }
  if (typeof startTime === "string" && startTime.trim()) {
    const parsed = new Date(startTime).getTime();
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return Date.now();
}

export default function CallTimer({ startTime }: CallTimerProps) {
  const initialStart = resolveStartMs(startTime);
  const connectTimeRef = useRef<number>(initialStart);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(() =>
    Math.max(0, Math.floor((Date.now() - initialStart) / 1000))
  );

  useEffect(() => {
    if (startTime !== undefined) {
      connectTimeRef.current = resolveStartMs(startTime);
    }
    const update = () => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - connectTimeRef.current) / 1000)));
    };
    update();

    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [startTime]);

  const mins = Math.floor(elapsedSeconds / 60);
  const secs = elapsedSeconds % 60;

  const formattedMins = String(mins).padStart(2, "0");
  const formattedSecs = String(secs).padStart(2, "0");

  return (
    <div className="font-mono text-xs sm:text-sm font-extrabold tracking-wider text-emerald-400 bg-emerald-950/60 px-3.5 py-1 rounded-full border border-emerald-500/30 shadow-inner">
      {formattedMins}:{formattedSecs}
    </div>
  );
}
