"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { MessageSquare, X } from "lucide-react";

const DISMISS_KEY = "belconnect_feedback_prompt_dismissed_at";
const COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

export function ContextualFeedbackBanner({
  module = "general",
  promptText = "Have a minute to share how BelConnect is working for you?",
}: {
  module?: string;
  promptText?: string;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(DISMISS_KEY);
      if (!raw || Date.now() - Number(raw) > COOLDOWN_MS) {
        setVisible(true);
      }
    } catch {
      setVisible(true);
    }
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    try {
      window.localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {}
    setVisible(false);
  };

  return (
    <aside
      aria-label="Voluntary feedback prompt"
      className="rounded-2xl border border-blue-500/20 bg-blue-500/5 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <div className="flex items-center gap-2.5 text-xs text-foreground">
        <MessageSquare className="h-4 w-4 text-blue-600 shrink-0" aria-hidden="true" />
        <span>{promptText}</span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <Link
          href={`/feedback?module=${encodeURIComponent(module)}`}
          className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition-colors"
        >
          Share Feedback
        </Link>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss feedback prompt"
          className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </aside>
  );
}
