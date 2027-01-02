"use client";

const OWNERSHIP_TTL_MS = 10_000;
const CHANNEL_NAME = "belconnect-call-media-ownership";

let cachedTabId: string | null = null;

export function getCallTabId(): string {
  if (cachedTabId) return cachedTabId;
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    cachedTabId = `tab-${crypto.randomUUID()}`;
  } else {
    cachedTabId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
  return cachedTabId;
}

function ownershipKey(callId: string, userId: string): string {
  return `belconnect_call_media_owner_${callId}_${userId}`;
}

interface OwnershipRecord {
  tabId: string;
  updatedAt: number;
}

function readRecord(callId: string, userId: string): OwnershipRecord | null {
  if (typeof window === "undefined" || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(ownershipKey(callId, userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OwnershipRecord;
    if (!parsed || typeof parsed.tabId !== "string" || typeof parsed.updatedAt !== "number") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeRecord(callId: string, userId: string, tabId: string): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    const rec: OwnershipRecord = { tabId, updatedAt: Date.now() };
    window.localStorage.setItem(ownershipKey(callId, userId), JSON.stringify(rec));
  } catch {}
}

function broadcastTakeover(callId: string, userId: string, ownerTabId: string): void {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const bc = new BroadcastChannel(CHANNEL_NAME);
    bc.postMessage({ type: "ownership:claimed", callId, userId, ownerTabId });
    bc.close();
  } catch {}
}

export function isCallMediaOwnedByAnotherTab(callId: string, userId: string): boolean {
  if (!callId || !userId || typeof window === "undefined") return false;
  const rec = readRecord(callId, userId);
  if (!rec) return false;
  const isFresh = Date.now() - rec.updatedAt < OWNERSHIP_TTL_MS;
  return isFresh && rec.tabId !== getCallTabId();
}

export function tryAcquireCallMediaOwnership(callId: string, userId: string): boolean {
  if (!callId || !userId || typeof window === "undefined") return true;
  const tabId = getCallTabId();
  const existing = readRecord(callId, userId);
  const now = Date.now();
  if (existing && existing.tabId !== tabId && now - existing.updatedAt < OWNERSHIP_TTL_MS) {
    return false;
  }
  writeRecord(callId, userId, tabId);
  return true;
}

export function forceTakeOverCallMediaOwnership(callId: string, userId: string): void {
  if (!callId || !userId || typeof window === "undefined") return;
  const tabId = getCallTabId();
  writeRecord(callId, userId, tabId);
  broadcastTakeover(callId, userId, tabId);
}

export function renewCallMediaOwnership(callId: string, userId: string): boolean {
  if (!callId || !userId || typeof window === "undefined") return true;
  const tabId = getCallTabId();
  const existing = readRecord(callId, userId);
  if (existing && existing.tabId !== tabId && Date.now() - existing.updatedAt < OWNERSHIP_TTL_MS) {
    return false;
  }
  writeRecord(callId, userId, tabId);
  return true;
}

export function releaseCallMediaOwnership(callId: string, userId: string): void {
  if (!callId || !userId || typeof window === "undefined" || !window.localStorage) return;
  try {
    const existing = readRecord(callId, userId);
    if (!existing || existing.tabId === getCallTabId()) {
      window.localStorage.removeItem(ownershipKey(callId, userId));
    }
  } catch {}
}

export function subscribeToCallMediaOwnership(
  callId: string,
  userId: string,
  onLostOwnership: () => void
): () => void {
  if (typeof window === "undefined" || !callId || !userId) return () => {};
  const tabId = getCallTabId();
  const key = ownershipKey(callId, userId);

  const onStorage = (e: StorageEvent) => {
    if (e.key === key && e.newValue) {
      try {
        const parsed = JSON.parse(e.newValue) as OwnershipRecord;
        if (parsed?.tabId && parsed.tabId !== tabId) {
          onLostOwnership();
        }
      } catch {}
    }
  };
  window.addEventListener("storage", onStorage);

  let bc: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      bc = new BroadcastChannel(CHANNEL_NAME);
      bc.onmessage = (ev) => {
        const msg = ev?.data;
        if (msg?.type === "ownership:claimed" && msg.callId === callId && msg.userId === userId && msg.ownerTabId !== tabId) {
          onLostOwnership();
        }
      };
    } catch {}
  }

  return () => {
    window.removeEventListener("storage", onStorage);
    if (bc) {
      try { bc.close(); } catch {}
    }
  };
}
