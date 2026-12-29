"use client";

import { useState, useEffect, useCallback } from "react";
import {
  MessageSquare,
  Star,
  Download,
  Search,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Edit3,
  X,
  ClipboardList,
} from "lucide-react";
import { authFetch } from "@/lib/authFetch";
import {
  ALLOWED_FEEDBACK_CATEGORIES,
  ALLOWED_FEEDBACK_MODULES,
  ALLOWED_FEEDBACK_PRIORITIES,
  ALLOWED_FEEDBACK_STATUSES,
} from "@/lib/feedback";

interface FeedbackItem {
  id: string;
  user_id: string;
  user_role: string;
  category: string;
  module: string;
  issue_type: string;
  rating: number | null;
  ease_of_use_rating: number | null;
  navigation_rating: number | null;
  performance_rating: number | null;
  module_rating: number | null;
  message: string;
  status: string;
  priority: string;
  internal_notes: string | null;
  user_response: string | null;
  resolution_notes: string | null;
  assigned_to: string | null;
  resolved_at: string | null;
  created_at: string;
}

interface FeedbackSummary {
  totalSubmissions: number;
  avgRating: number | null;
  ratedCount: number;
  openIssues: number;
  resolvedIssues: number;
  resolutionRatePct: number;
  bugReports: number;
  featureRequests: number;
  ratingDistribution: { rating: number; count: number }[];
  roleSatisfaction: { role: string; count: number; avg_rating: string | null }[];
  moduleSatisfaction: { module: string; count: number; avg_rating: string | null }[];
  dailyTrend: { day: string; count: number }[];
}

interface UsabilityItem {
  id: string;
  tester_id: string;
  tester_role: string;
  assigned_task: string;
  completed: boolean;
  time_taken_seconds: number | null;
  assistance_required: boolean;
  difficulties: string | null;
  satisfaction_rating: number | null;
  suggestions: string | null;
  created_at: string;
}

export function AdminFeedbackPanel() {
  const [subTab, setSubTab] = useState<"feedback" | "usability">("feedback");
  const [items, setItems] = useState<FeedbackItem[]>([]);
  const [summary, setSummary] = useState<FeedbackSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [moduleFilter, setModuleFilter] = useState("");
  const [ratingFilter, setRatingFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  // Issue Management Modal
  const [editingItem, setEditingItem] = useState<FeedbackItem | null>(null);
  const [editStatus, setEditStatus] = useState("new");
  const [editPriority, setEditPriority] = useState("medium");
  const [editCategory, setEditCategory] = useState("general");
  const [editAssignedTo, setEditAssignedTo] = useState("");
  const [editInternalNotes, setEditInternalNotes] = useState("");
  const [editUserResponse, setEditUserResponse] = useState("");
  const [editResolutionNotes, setEditResolutionNotes] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // Usability Sessions
  const [usabilityItems, setUsabilityItems] = useState<UsabilityItem[]>([]);
  const [usabilitySummary, setUsabilitySummary] = useState<{ totalSessions: number; completedCount: number; completionRatePct: number | null } | null>(null);

  const buildQueryString = useCallback(() => {
    const params = new URLSearchParams();
    if (search.trim()) params.set("search", search.trim());
    if (roleFilter) params.set("role", roleFilter);
    if (categoryFilter) params.set("category", categoryFilter);
    if (moduleFilter) params.set("module", moduleFilter);
    if (ratingFilter) params.set("rating", ratingFilter);
    if (priorityFilter) params.set("priority", priorityFilter);
    if (statusFilter) params.set("status", statusFilter);
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (dateTo) params.set("dateTo", dateTo);
    params.set("page", String(page));
    params.set("limit", "15");
    return params.toString();
  }, [search, roleFilter, categoryFilter, moduleFilter, ratingFilter, priorityFilter, statusFilter, dateFrom, dateTo, page]);

  const fetchFeedback = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = buildQueryString();
      const res = await authFetch(`/api/admin/feedback?${qs}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load feedback");
      setItems(data.items || []);
      setSummary(data.summary || null);
      setTotalPages(data.pagination?.totalPages || 1);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load feedback analytics.");
    } finally {
      setLoading(false);
    }
  }, [buildQueryString]);

  const fetchUsability = useCallback(async () => {
    try {
      const res = await authFetch("/api/admin/feedback/usability");
      const data = await res.json();
      if (res.ok) {
        setUsabilityItems(data.items || []);
        setUsabilitySummary(data.summary || null);
      }
    } catch {}
  }, []);

  useEffect(() => {
    void fetchFeedback();
    void fetchUsability();
  }, [fetchFeedback, fetchUsability]);

  const handleExportCsv = async () => {
    const qs = buildQueryString();
    const res = await authFetch(`/api/admin/feedback?${qs}&export=csv`);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `belconnect-feedback-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportUsabilityCsv = async () => {
    const res = await authFetch("/api/admin/feedback/usability?export=csv");
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `belconnect-usability-sessions-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openEditModal = (item: FeedbackItem) => {
    setEditingItem(item);
    setEditStatus(item.status || "new");
    setEditPriority(item.priority || "medium");
    setEditCategory(item.category || "general");
    setEditAssignedTo(item.assigned_to || "");
    setEditInternalNotes(item.internal_notes || "");
    setEditUserResponse(item.user_response || "");
    setEditResolutionNotes(item.resolution_notes || "");
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    setSavingEdit(true);
    try {
      const res = await authFetch(`/api/admin/feedback/${encodeURIComponent(editingItem.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: editStatus,
          priority: editPriority,
          category: editCategory,
          assignedTo: editAssignedTo,
          internalNotes: editInternalNotes,
          userResponse: editUserResponse,
          resolutionNotes: editResolutionNotes,
        }),
      });
      if (res.ok) {
        setEditingItem(null);
        await fetchFeedback();
      }
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab("feedback")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              subTab === "feedback" ? "bg-indigo-600 text-white" : "bg-white border border-slate-200 text-slate-700"
            }`}
          >
            User Experience Feedback
          </button>
          <button
            type="button"
            onClick={() => setSubTab("usability")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 ${
              subTab === "usability" ? "bg-indigo-600 text-white" : "bg-white border border-slate-200 text-slate-700"
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            Usability Testing ({usabilitySummary?.totalSessions ?? 0})
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchFeedback()}
            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {subTab === "feedback" ? (
        <>
          {/* Summary KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-[11px] font-semibold text-slate-500">Total Submissions</p>
              <p className="text-2xl font-extrabold text-slate-900 mt-1">{summary?.totalSubmissions ?? 0}</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-[11px] font-semibold text-slate-500">Avg App Rating</p>
              <p className="text-2xl font-extrabold text-amber-600 mt-1 flex items-center gap-1">
                {summary?.avgRating ?? "—"} <Star className="w-4 h-4 fill-amber-500 text-amber-500" />
              </p>
              <p className="text-[10px] text-slate-400">n = {summary?.ratedCount ?? 0} rated</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-[11px] font-semibold text-slate-500">Open Issues</p>
              <p className="text-2xl font-extrabold text-blue-600 mt-1">{summary?.openIssues ?? 0}</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-[11px] font-semibold text-slate-500">Resolved Rate</p>
              <p className="text-2xl font-extrabold text-emerald-600 mt-1">{summary?.resolutionRatePct ?? 0}%</p>
              <p className="text-[10px] text-slate-400">{summary?.resolvedIssues ?? 0} resolved</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-[11px] font-semibold text-slate-500">Bug Reports</p>
              <p className="text-2xl font-extrabold text-rose-600 mt-1">{summary?.bugReports ?? 0}</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-[11px] font-semibold text-slate-500">Feature Requests</p>
              <p className="text-2xl font-extrabold text-violet-600 mt-1">{summary?.featureRequests ?? 0}</p>
            </div>
          </div>

          {/* Role & Module Satisfaction Breakdown */}
          {summary && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
                <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Satisfaction by Role</h3>
                {summary.roleSatisfaction.length === 0 ? (
                  <p className="text-xs text-slate-400">No role feedback recorded yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {summary.roleSatisfaction.map((r) => (
                      <div key={r.role} className="flex items-center justify-between text-xs border-b border-slate-100 pb-1">
                        <span className="font-semibold text-slate-700 capitalize">{r.role.replace("_", " ")}</span>
                        <span className="text-slate-500">
                          {r.avg_rating ? `${r.avg_rating}/5` : "No rating"} (n={r.count})
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
                <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Satisfaction by Module</h3>
                {summary.moduleSatisfaction.length === 0 ? (
                  <p className="text-xs text-slate-400">No module feedback recorded yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {summary.moduleSatisfaction.map((m) => (
                      <div key={m.module} className="flex items-center justify-between text-xs border-b border-slate-100 pb-1">
                        <span className="font-semibold text-slate-700 capitalize">{m.module.replace("_", " ")}</span>
                        <span className="text-slate-500">
                          {m.avg_rating ? `${m.avg_rating}/5` : "No rating"} (n={m.count})
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Filters */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
            <div className="col-span-2 relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                aria-label="Search feedback comments"
                placeholder="Search comments..."
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                className="w-full pl-8 pr-2 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-900"
              />
            </div>
            <select aria-label="Filter by role" value={roleFilter} onChange={(e) => { setRoleFilter(e.target.value); setPage(1); }} className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-900">
              <option value="">All Roles</option>
              <option value="user">Customer</option>
              <option value="provider">Provider</option>
              <option value="job_seeker">Job Seeker</option>
              <option value="job_provider">Employer</option>
            </select>
            <select aria-label="Filter by module" value={moduleFilter} onChange={(e) => { setModuleFilter(e.target.value); setPage(1); }} className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-900">
              <option value="">All Modules</option>
              {ALLOWED_FEEDBACK_MODULES.map((m) => (
                <option key={m} value={m}>{m.replace("_", " ")}</option>
              ))}
            </select>
            <select aria-label="Filter by status" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-900">
              <option value="">All Statuses</option>
              {ALLOWED_FEEDBACK_STATUSES.map((s) => (
                <option key={s} value={s}>{s.replace("_", " ")}</option>
              ))}
            </select>
            <select aria-label="Filter by priority" value={priorityFilter} onChange={(e) => { setPriorityFilter(e.target.value); setPage(1); }} className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-900">
              <option value="">All Priorities</option>
              {ALLOWED_FEEDBACK_PRIORITIES.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
            <select aria-label="Filter by rating" value={ratingFilter} onChange={(e) => { setRatingFilter(e.target.value); setPage(1); }} className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-900">
              <option value="">All Ratings</option>
              {[5, 4, 3, 2, 1].map((r) => (
                <option key={r} value={r}>{r} Stars</option>
              ))}
            </select>
            <input
              type="date"
              aria-label="Filter from date"
              value={dateFrom}
              onChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
              className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-900"
            />
          </div>

          {/* Feedback List */}
          {loading ? (
            <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-xs text-slate-500">
              Loading feedback submissions...
            </div>
          ) : items.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 p-10 text-center space-y-2">
              <MessageSquare className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-bold text-slate-700">No feedback matches your filters</p>
              <p className="text-xs text-slate-500">Submissions from customers, providers, job seekers, and employers will appear here.</p>
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px]">
                  <tr>
                    <th className="px-4 py-3">Date & Role</th>
                    <th className="px-4 py-3">Category / Module</th>
                    <th className="px-4 py-3">Rating</th>
                    <th className="px-4 py-3">Comment</th>
                    <th className="px-4 py-3">Status & Priority</th>
                    <th className="px-4 py-3 text-right">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-semibold text-slate-900">{new Date(item.created_at).toLocaleDateString()}</div>
                        <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold uppercase">
                          {item.user_role}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-800">{item.category}</div>
                        <div className="text-[11px] text-slate-500">{item.module} • {item.issue_type}</div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap font-bold text-amber-600">
                        {item.rating ? `${item.rating}/5 ★` : "—"}
                      </td>
                      <td className="px-4 py-3 max-w-xs">
                        <p className="text-slate-700 line-clamp-2">{item.message}</p>
                        {item.user_response && (
                          <p className="text-[11px] text-emerald-700 mt-1 flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3 shrink-0" /> Replied
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="inline-block px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-bold text-[10px] uppercase mr-1">
                          {item.status}
                        </span>
                        <span className="inline-block px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold text-[10px] uppercase">
                          {item.priority}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openEditModal(item)}
                          className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-700 text-white font-semibold inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3 h-3" /> Manage
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {totalPages > 1 && (
            <div className="flex items-center justify-end gap-2 text-xs">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded border border-slate-300 bg-white disabled:opacity-40"
              >
                Prev
              </button>
              <span className="text-slate-600">Page {page} of {totalPages}</span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1 rounded border border-slate-300 bg-white disabled:opacity-40"
              >
                Next
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Voluntary Usability Testing Sessions</h3>
              <p className="text-xs text-slate-500">
                Collected from invited testers ({usabilitySummary?.totalSessions ?? 0} sessions, {usabilitySummary?.completionRatePct ?? 0}% completed)
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleExportUsabilityCsv()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export Usability CSV
            </button>
          </div>
          {usabilityItems.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">No usability testing sessions recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px]">
                  <tr>
                    <th className="px-3 py-2">Task</th>
                    <th className="px-3 py-2">Role</th>
                    <th className="px-3 py-2">Result</th>
                    <th className="px-3 py-2">Time</th>
                    <th className="px-3 py-2">Assistance Required</th>
                    <th className="px-3 py-2">Satisfaction</th>
                    <th className="px-3 py-2">Difficulties</th>
                    <th className="px-3 py-2">Suggestions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {usabilityItems.map((u) => (
                    <tr key={u.id}>
                      <td className="px-3 py-2 font-semibold text-slate-900">{u.assigned_task}</td>
                      <td className="px-3 py-2 text-slate-600">{u.tester_role}</td>
                      <td className="px-3 py-2">{u.completed ? "Completed" : "Failed"}</td>
                      <td className="px-3 py-2">{u.time_taken_seconds !== null ? `${u.time_taken_seconds}s` : "—"}</td>
                      <td className="px-3 py-2">
                        <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          u.assistance_required ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"
                        }`}>
                          {u.assistance_required ? "Yes" : "No"}
                        </span>
                      </td>
                      <td className="px-3 py-2">{u.satisfaction_rating ? `${u.satisfaction_rating}/5` : "—"}</td>
                      <td className="px-3 py-2 text-slate-600 max-w-xs">{u.difficulties || "—"}</td>
                      <td className="px-3 py-2 text-slate-600 max-w-xs">{u.suggestions || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Issue Management Modal */}
      {editingItem && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveEdit} className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-lg w-full p-5 space-y-3 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="text-sm font-bold text-slate-900">Manage Feedback ({editingItem.id})</h3>
              <button type="button" onClick={() => setEditingItem(null)} aria-label="Close modal" className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-700 bg-slate-50 p-3 rounded-lg">{editingItem.message}</p>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">Status</label>
                <select value={editStatus} onChange={(e) => setEditStatus(e.target.value)} className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-900">
                  {ALLOWED_FEEDBACK_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">Priority</label>
                <select value={editPriority} onChange={(e) => setEditPriority(e.target.value)} className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-900">
                  {ALLOWED_FEEDBACK_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">Category</label>
                <select value={editCategory} onChange={(e) => setEditCategory(e.target.value)} className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-900">
                  {ALLOWED_FEEDBACK_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">Assigned Developer / Owner</label>
              <input type="text" value={editAssignedTo} onChange={(e) => setEditAssignedTo(e.target.value)} placeholder="e.g. admin-team" className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-900" />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">Internal Admin Notes (Never shown to users)</label>
              <textarea rows={2} value={editInternalNotes} onChange={(e) => setEditInternalNotes(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-900" />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">Response Visible to User</label>
              <textarea rows={2} value={editUserResponse} onChange={(e) => setEditUserResponse(e.target.value)} placeholder="Optional update visible in user's feedback history..." className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-900" />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">Resolution Summary</label>
              <textarea rows={2} value={editResolutionNotes} onChange={(e) => setEditResolutionNotes(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-900" />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingItem(null)} className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 text-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={savingEdit} className="px-4 py-1.5 text-xs font-bold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50">
                {savingEdit ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
