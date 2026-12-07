"use client";

import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Icon } from "./Icon";

type ToastKind = "success" | "error" | "info";

interface ToastInput {
  title: string;
  message?: string;
  kind?: ToastKind;
  duration?: number;
}

interface ToastItem extends ToastInput {
  id: number;
  kind: ToastKind;
}

const ToastContext = createContext<(input: ToastInput) => void>(() => {});

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  const dismiss = useCallback((id: number) => {
    setItems((current) => current.filter((item) => item.id !== id));
    const timer = timers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
  }, []);

  const push = useCallback(
    (input: ToastInput) => {
      const id = nextId.current++;
      const item: ToastItem = { ...input, id, kind: input.kind ?? "info" };
      setItems((current) => [...current.slice(-3), item]);
      const timer = setTimeout(() => dismiss(id), input.duration ?? 4200);
      timers.current.set(id, timer);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {items.map((item) => (
          <div key={item.id} className={`toast ${item.kind}`}>
            <Icon
              name={item.kind === "success" ? "circle-check" : item.kind === "error" ? "alert" : "info"}
              size={15}
            />
            <div className="grow">
              <strong>{item.title}</strong>
              {item.message ? <span>{item.message}</span> : null}
            </div>
            <button
              type="button"
              className="icon-button"
              style={{ width: 22, height: 22 }}
              onClick={() => dismiss(item.id)}
              aria-label="Dismiss notification"
            >
              <Icon name="close" size={12} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
