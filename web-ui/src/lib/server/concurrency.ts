import "server-only";
import { getServerConfig } from "./config";
import { ApiError } from "./errors";

interface Waiter {
  signal: AbortSignal;
  resolve(release: () => void): void;
  reject(error: Error): void;
  onAbort(): void;
}

let active = 0;
const waiting: Waiter[] = [];

function releaseSlot(): void {
  active = Math.max(0, active - 1);
  while (waiting.length) {
    const waiter = waiting.shift()!;
    waiter.signal.removeEventListener("abort", waiter.onAbort);
    if (waiter.signal.aborted) continue;
    active += 1;
    waiter.resolve(makeRelease());
    return;
  }
}

function makeRelease(): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    releaseSlot();
  };
}

export async function acquireConcurrency(signal: AbortSignal): Promise<() => void> {
  if (signal.aborted) throw new ApiError("Yêu cầu đã bị hủy.", "CANCELLED", 499);
  if (active < getServerConfig().maxConcurrency) {
    active += 1;
    return makeRelease();
  }
  return new Promise((resolve, reject) => {
    const waiter: Waiter = {
      signal,
      resolve,
      reject,
      onAbort: () => {
        const index = waiting.indexOf(waiter);
        if (index >= 0) waiting.splice(index, 1);
        reject(new ApiError("Yêu cầu đã bị hủy.", "CANCELLED", 499));
      },
    };
    waiting.push(waiter);
    signal.addEventListener("abort", waiter.onAbort, { once: true });
    if (signal.aborted) waiter.onAbort();
  });
}