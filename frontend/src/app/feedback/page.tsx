"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Star,
  MessageSquare,
  CheckCircle2,
  AlertCircle,
  Loader2,
  LogIn,
  ShieldAlert,
  History,
  ClipboardCheck,
} from "lucide-react";
import Footer from "@/components/sections/Footer";
import { useAuthStore } from "@/store/useAuthStore";
import { authFetch } from "@/lib/authFetch";
import { useTranslation } from "@/lib/i18n";

const FEEDBACK_CATEGORIES = [
  { value: "general", label: "General Feedback" },
  { value: "booking_flow", label: "Booking Experience" },
  { value: "calling_chat", label: "Calling & Chat" },
  { value: "location_tracking", label: "Location & Tracking" },
  { value: "navigation", label: "Navigation & Ease of Use" },
  { value: "registration", label: "Registration & Login" },
  { value: "performance", label: "Speed & Performance" },
  { value: "provider_dashboard", label: "Provider Dashboard" },
  { value: "job_portal", label: "Job Portal" },
  { value: "bug_report", label: "Report a Bug" },
  { value: "feature_request", label: "Feature Suggestion" },
] as const;

const FEEDBACK_MODULES = [
  { value: "general", label: "General App" },
  { value: "navigation", label: "Navigation" },
  { value: "registration", label: "Registration / Login" },
  { value: "performance", label: "Performance" },
  { value: "booking", label: "Service Booking" },
  { value: "calling_chat", label: "Calling & Chat" },
  { value: "location_tracking", label: "Location Tracking" },
  { value: "provider_dashboard", label: "Provider Dashboard" },
  { value: "job_portal", label: "Job Portal" },
] as const;

interface MyFeedbackItem {
  id: string;
  category: string;
  module: string;
  issueType: string;
  rating: number | null;
  message: string;
  status: string;
  userResponse: string | null;
  createdAt: string;
}

function StarRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2 border-b border-border/50 last:border-none">
      <span className="text-xs font-medium text-foreground">{label}</span>
      <div className="flex items-center gap-1.5">
        {[1, 2, 3, 4, 5].map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => onChange(value === s ? null : s)}
            aria-label={`${label}: ${s} stars`}
            className="p-1 rounded hover:bg-muted transition-colors cursor-pointer"
          >
            <Star
              className={`h-4 w-4 ${
                value !== null && s <= value
                  ? "fill-amber-400 text-amber-400"
                  : "text-muted-foreground/40"
              }`}
            />
          </button>
        ))}
        <button
          type="button"
          onClick={() => onChange(null)}
          className={`ml-1 px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
            value === null ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          N/A
        </button>
      </div>
    </div>
  );
}

export default function FeedbackPage() {
  const { currentUser, isCheckingSession, sessionChecked, checkSession } = useAuthStore();
  const { t } = useTranslation();

  useEffect(() => {
    checkSession().catch(() => {});
  }, [checkSession]);

  const [tab, setTab] = useState<"submit" | "history" | "usability">("submit");
  const [roleContext, setRoleContext] = useState<"customer" | "provider" | "job_seeker" | "employer">("customer");
  const [category, setCategory] = useState<string>("general");
  const [moduleName, setModuleName] = useState<string>("general");
  const [rating, setRating] = useState<number | null>(null);
  const [easeOfUseRating, setEaseOfUseRating] = useState<number | null>(null);
  const [navigationRating, setNavigationRating] = useState<number | null>(null);
  const [performanceRating, setPerformanceRating] = useState<number | null>(null);
  const [moduleRating, setModuleRating] = useState<number | null>(null);
  const [message, setMessage] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // History
  const [history, setHistory] = useState<MyFeedbackItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Usability Evaluation Form
  const [assignedTask, setAssignedTask] = useState("");
  const [completed, setCompleted] = useState(true);
  const [timeTakenSeconds, setTimeTakenSeconds] = useState("");
  const [assistanceRequired, setAssistanceRequired] = useState(false);
  const [difficulties, setDifficulties] = useState("");
  const [satisfactionRating, setSatisfactionRating] = useState<number | null>(null);
  const [suggestions, setSuggestions] = useState("");

  const isAuthenticated = Boolean(currentUser);

  useEffect(() => {
    if (currentUser?.role === "provider") setRoleContext("provider");
    else if (currentUser?.role === "job_provider") setRoleContext("employer");
    else setRoleContext("customer");
  }, [currentUser?.role]);

  const loadHistory = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoadingHistory(true);
    try {
      const res = await authFetch("/api/feedback");
      const data = await res.json();
      if (res.ok && Array.isArray(data.items)) {
        setHistory(data.items);
      }
    } finally {
      setLoadingHistory(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (tab === "history") {
      void loadHistory();
    }
  }, [tab, loadHistory]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!isAuthenticated) {
      setErrorMessage("Please sign in to submit voluntary feedback.");
      return;
    }
    if (!message.trim()) {
      setErrorMessage("Please enter your feedback comments.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await authFetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          module: moduleName,
          roleContext,
          rating,
          easeOfUseRating,
          navigationRating,
          performanceRating,
          moduleRating,
          message: message.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setSuccessMessage(data.message || "Thank you! Your feedback has been recorded.");
        setMessage("");
        setRating(null);
        setEaseOfUseRating(null);
        setNavigationRating(null);
        setPerformanceRating(null);
        setModuleRating(null);
      } else {
        setErrorMessage(data.error || "Could not submit feedback. Please try again.");
      }
    } catch {
      setErrorMessage("Network error. Please check your connection and try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUsabilitySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!isAuthenticated) {
      setErrorMessage("Please sign in to submit usability evaluation.");
      return;
    }
    if (!assignedTask.trim()) {
      setErrorMessage("Please enter the assigned usability task.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await authFetch("/api/feedback/usability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          assignedTask: assignedTask.trim(),
          completed,
          timeTakenSeconds: timeTakenSeconds ? Number(timeTakenSeconds) : null,
          assistanceRequired,
          difficulties: difficulties.trim(),
          satisfactionRating,
          suggestions: suggestions.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setSuccessMessage(data.message || "Usability evaluation recorded.");
        setAssignedTask("");
        setTimeTakenSeconds("");
        setDifficulties("");
        setSuggestions("");
        setSatisfactionRating(null);
      } else {
        setErrorMessage(data.error || "Failed to save usability evaluation.");
      }
    } catch {
      setErrorMessage("Network error. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <main className="flex-1 pt-24 pb-16 px-4 sm:px-6 lg:px-8 max-w-3xl mx-auto w-full space-y-6">
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-4 w-4" /> {t("common.back") !== "common.back" ? t("common.back") : "Back"}
          </Link>
        </div>

        <div className="space-y-1">
          <h1 className="font-heading text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
            BelConnect Experience &amp; Feedback
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground">
            Share voluntary feedback to help improve BelConnect. We do not record sessions or track your screen.
          </p>
        </div>

        {/* Privacy Notice */}
        <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-3.5 flex items-start gap-2.5 text-xs text-muted-foreground">
          <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Please do not include passwords, OTPs, payment details, tokens, or government ID numbers in your comments.
          </span>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-border pb-3">
          <button
            type="button"
            onClick={() => { setTab("submit"); setErrorMessage(null); setSuccessMessage(null); }}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
              tab === "submit" ? "bg-blue-600 text-white" : "bg-card border border-border text-foreground hover:bg-muted"
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" /> Submit Feedback
          </button>
          <button
            type="button"
            onClick={() => { setTab("history"); setErrorMessage(null); setSuccessMessage(null); }}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
              tab === "history" ? "bg-blue-600 text-white" : "bg-card border border-border text-foreground hover:bg-muted"
            }`}
          >
            <History className="h-3.5 w-3.5" /> My Submissions
          </button>
          <button
            type="button"
            onClick={() => { setTab("usability"); setErrorMessage(null); setSuccessMessage(null); }}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
              tab === "usability" ? "bg-blue-600 text-white" : "bg-card border border-border text-foreground hover:bg-muted"
            }`}
          >
            <ClipboardCheck className="h-3.5 w-3.5" /> Usability Testing Form
          </button>
        </div>

        {!isAuthenticated && (isCheckingSession || !sessionChecked) ? (
          <div className="rounded-2xl border border-border bg-card p-4 flex items-center gap-2.5 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
            <span>Checking your session...</span>
          </div>
        ) : !isAuthenticated ? (
          <div className="rounded-2xl border border-blue-500/20 bg-blue-500/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="text-xs font-medium text-foreground">
              Sign in to submit feedback and track administrator responses.
            </span>
            <Link
              href="/auth?mode=login&returnTo=/feedback"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700"
            >
              <LogIn className="h-3.5 w-3.5" /> Sign In
            </Link>
          </div>
        ) : null}

        {errorMessage && (
          <div role="alert" className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs font-bold flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {successMessage && (
          <div role="status" className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-xs font-bold flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{successMessage}</span>
          </div>
        )}

        {tab === "submit" && (
          <form onSubmit={handleSubmit} className="rounded-3xl border border-border bg-card p-5 sm:p-7 space-y-5 shadow-sm">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="fb-role" className="block text-xs font-bold text-muted-foreground mb-1">Your Perspective</label>
                <select
                  id="fb-role"
                  value={roleContext}
                  onChange={(e) => setRoleContext(e.target.value as typeof roleContext)}
                  className="w-full px-3 py-2.5 rounded-xl border border-border bg-background text-xs font-medium"
                >
                  <option value="customer">Customer</option>
                  <option value="provider">Service Provider</option>
                  <option value="job_seeker">Job Seeker</option>
                  <option value="employer">Employer</option>
                </select>
              </div>
              <div>
                <label htmlFor="fb-category" className="block text-xs font-bold text-muted-foreground mb-1">Category</label>
                <select
                  id="fb-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-border bg-background text-xs font-medium"
                >
                  {FEEDBACK_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="fb-module" className="block text-xs font-bold text-muted-foreground mb-1">App Module</label>
                <select
                  id="fb-module"
                  value={moduleName}
                  onChange={(e) => setModuleName(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-border bg-background text-xs font-medium"
                >
                  {FEEDBACK_MODULES.map((m) => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="rounded-2xl border border-border/60 bg-muted/20 p-4">
              <p className="text-xs font-bold text-foreground mb-2">Optional Experience Ratings (or leave N/A)</p>
              <StarRow label="Overall Experience" value={rating} onChange={setRating} />
              <StarRow label="Ease of Use" value={easeOfUseRating} onChange={setEaseOfUseRating} />
              <StarRow label="Navigation" value={navigationRating} onChange={setNavigationRating} />
              <StarRow label="Speed & Responsiveness" value={performanceRating} onChange={setPerformanceRating} />
              {roleContext === "provider" && (
                <StarRow label="Provider Dashboard Experience" value={moduleRating} onChange={setModuleRating} />
              )}
              {(roleContext === "job_seeker" || roleContext === "employer") && (
                <StarRow label="Job Portal Experience" value={moduleRating} onChange={setModuleRating} />
              )}
            </div>

            <div>
              <label htmlFor="fb-message" className="block text-xs font-bold text-muted-foreground mb-1.5">
                Comments, Bug Details, or Suggestions *
              </label>
              <textarea
                id="fb-message"
                rows={4}
                required
                maxLength={3000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Tell us what worked well or what we should improve..."
                className="w-full px-4 py-3 rounded-2xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {isSubmitting ? "Submitting..." : "Submit Feedback"}
            </button>
          </form>
        )}

        {tab === "history" && (
          <div className="space-y-3">
            {loadingHistory ? (
              <div className="p-8 text-center text-xs text-muted-foreground">Loading your feedback submissions...</div>
            ) : history.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
                You have not submitted any feedback yet.
              </div>
            ) : (
              history.map((item) => (
                <div key={item.id} className="rounded-2xl border border-border bg-card p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-foreground capitalize">
                      {item.category.replace("_", " ")} • {item.module.replace("_", " ")}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 text-[10px] font-bold uppercase">
                      {item.status.replace("_", " ")}
                    </span>
                  </div>
                  <p className="text-xs text-foreground">{item.message}</p>
                  {item.userResponse && (
                    <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-700 dark:text-emerald-300">
                      <span className="font-bold block mb-0.5">BelConnect Team Response:</span>
                      {item.userResponse}
                    </div>
                  )}
                  <p className="text-[10px] text-muted-foreground">
                    Submitted on {new Date(item.createdAt).toLocaleDateString()}
                  </p>
                </div>
              ))
            )}
          </div>
        )}

        {tab === "usability" && (
          <form onSubmit={handleUsabilitySubmit} className="rounded-3xl border border-border bg-card p-5 sm:p-7 space-y-4 shadow-sm">
            <p className="text-xs text-muted-foreground">
              Voluntary evaluation form for invited usability testers. Only record actual task observations.
            </p>
            <div>
              <label htmlFor="ut-task" className="block text-xs font-bold text-muted-foreground mb-1">Assigned Task *</label>
              <input
                id="ut-task"
                type="text"
                required
                value={assignedTask}
                onChange={(e) => setAssignedTask(e.target.value)}
                placeholder="e.g. Book an electrician for tomorrow 10 AM"
                className="w-full px-3.5 py-2.5 rounded-xl border border-border bg-background text-sm"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="ut-status" className="block text-xs font-bold text-muted-foreground mb-1">Task Outcome</label>
                <select
                  id="ut-status"
                  value={completed ? "yes" : "no"}
                  onChange={(e) => setCompleted(e.target.value === "yes")}
                  className="w-full px-3 py-2.5 rounded-xl border border-border bg-background text-xs"
                >
                  <option value="yes">Completed</option>
                  <option value="no">Failed / Blocked</option>
                </select>
              </div>
              <div>
                <label htmlFor="ut-time" className="block text-xs font-bold text-muted-foreground mb-1">Time Taken (seconds)</label>
                <input
                  id="ut-time"
                  type="number"
                  min={0}
                  value={timeTakenSeconds}
                  onChange={(e) => setTimeTakenSeconds(e.target.value)}
                  placeholder="e.g. 95"
                  className="w-full px-3 py-2.5 rounded-xl border border-border bg-background text-xs"
                />
              </div>
              <div>
                <label htmlFor="ut-assist" className="block text-xs font-bold text-muted-foreground mb-1">Assistance Required?</label>
                <select
                  id="ut-assist"
                  value={assistanceRequired ? "yes" : "no"}
                  onChange={(e) => setAssistanceRequired(e.target.value === "yes")}
                  className="w-full px-3 py-2.5 rounded-xl border border-border bg-background text-xs"
                >
                  <option value="no">No</option>
                  <option value="yes">Yes</option>
                </select>
              </div>
            </div>
            <StarRow label="Task Satisfaction Rating" value={satisfactionRating} onChange={setSatisfactionRating} />
            <div>
              <label htmlFor="ut-diff" className="block text-xs font-bold text-muted-foreground mb-1">Difficulties Encountered</label>
              <textarea
                id="ut-diff"
                rows={2}
                value={difficulties}
                onChange={(e) => setDifficulties(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-border bg-background text-xs"
              />
            </div>
            <div>
              <label htmlFor="ut-sug" className="block text-xs font-bold text-muted-foreground mb-1">Improvement Suggestions</label>
              <textarea
                id="ut-sug"
                rows={2}
                value={suggestions}
                onChange={(e) => setSuggestions(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-border bg-background text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-bold cursor-pointer"
            >
              {isSubmitting ? "Submitting..." : "Submit Usability Evaluation"}
            </button>
          </form>
        )}
      </main>
      <Footer />
    </div>
  );
}
