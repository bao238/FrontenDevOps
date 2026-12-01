import { useEffect, useRef } from "react";

const API_BASE = (import.meta as any).env?.VITE_API_URL || "/api";

export type RealtimeEventType =
  | "orders_updated"
  | "products_updated"
  | "reviews_updated"
  | "categories_updated"
  | "coupons_updated"
  | "notifications_updated"
  | "users_updated";

const EVENT_TYPES: RealtimeEventType[] = [
  "orders_updated",
  "products_updated",
  "reviews_updated",
  "categories_updated",
  "coupons_updated",
  "notifications_updated",
  "users_updated"
];

let sharedEventSource: EventSource | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let subscriberCount = 0;

function dispatchRealtime(type: RealtimeEventType, detail: any) {
  try {
    window.dispatchEvent(new CustomEvent(`bookstore:sse:${type}`, { detail }));
  } catch {
    // ignore
  }
}

function ensureEventSource() {
  if (typeof window === "undefined" || typeof EventSource === "undefined") return;
  if (sharedEventSource && sharedEventSource.readyState !== EventSource.CLOSED) return;

  try {
    const es = new EventSource(`${API_BASE}/events`);
    sharedEventSource = es;

    EVENT_TYPES.forEach((evt) => {
      es.addEventListener(evt, (e: MessageEvent) => {
        let parsed: any = {};
        try {
          parsed = e.data ? JSON.parse(e.data) : {};
        } catch {
          parsed = {};
        }
        dispatchRealtime(evt, parsed);
      });
    });

    es.onerror = () => {
      if (sharedEventSource === es) {
        es.close();
        sharedEventSource = null;
      }
      if (subscriberCount > 0 && !reconnectTimer) {
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          if (subscriberCount > 0) {
            ensureEventSource();
          }
        }, 2000);
      }
    };
  } catch {
    // ignore SSE init errors
  }
}

/**
 * Hook đăng ký nhận sự kiện Server-Sent Events (SSE) tức thì 0ms mà không cần F5.
 * Sử dụng callbackRef để luôn gọi hàm mới nhất mà không bị stale closure.
 */
export function useRealtimeEvent(
  events: RealtimeEventType | RealtimeEventType[],
  callback: (detail?: any) => void
) {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  const eventListKey = Array.isArray(events) ? events.join(",") : events;

  useEffect(() => {
    const eventList = eventListKey.split(",") as RealtimeEventType[];
    subscriberCount++;
    ensureEventSource();

    const handler = (e: Event) => {
      const customEvt = e as CustomEvent;
      callbackRef.current(customEvt.detail);
    };

    eventList.forEach((evt) => {
      window.addEventListener(`bookstore:sse:${evt}`, handler);
    });

    return () => {
      eventList.forEach((evt) => {
        window.removeEventListener(`bookstore:sse:${evt}`, handler);
      });
      subscriberCount = Math.max(0, subscriberCount - 1);
      if (subscriberCount === 0 && sharedEventSource) {
        sharedEventSource.close();
        sharedEventSource = null;
      }
    };
  }, [eventListKey]);
}
