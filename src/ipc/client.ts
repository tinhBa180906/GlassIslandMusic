import { invoke, type InvokeArgs } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { AppError, AppEventMap, ErrorCode } from "../types";

const VALID_ERROR_CODES: ReadonlySet<string> = new Set<ErrorCode>([
  "INVALID_INPUT",
  "NOT_FOUND",
  "UNAUTHORIZED",
  "RATE_LIMITED",
  "NETWORK_ERROR",
  "PROVIDER_ERROR",
  "AUDIO_DEVICE_ERROR",
  "DXGI_UNAVAILABLE",
  "STORAGE_ERROR",
  "INTERNAL_ERROR",
]);

export function isAppError(err: unknown): err is AppError {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const candidate = err as Record<string, unknown>;
  return (
    typeof candidate["code"] === "string" &&
    VALID_ERROR_CODES.has(candidate["code"]) &&
    typeof candidate["message"] === "string" &&
    typeof candidate["retryable"] === "boolean"
  );
}

export function normalizeAppError(err: unknown): AppError {
  if (isAppError(err)) {
    return err;
  }
  if (err instanceof Error) {
    return {
      code: "INTERNAL_ERROR",
      message: err.message,
      retryable: false,
    };
  }
  if (typeof err === "string") {
    return {
      code: "INTERNAL_ERROR",
      message: err,
      retryable: false,
    };
  }
  return {
    code: "INTERNAL_ERROR",
    message: "An unexpected IPC error occurred.",
    retryable: false,
  };
}

export async function invokeCommand<
  TResponse,
  TArgs extends InvokeArgs | undefined = undefined,
>(command: string, args?: TArgs): Promise<TResponse> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
    const unavailableError: AppError = {
      code: "INTERNAL_ERROR",
      message:
        "Desktop backend unavailable — please launch via GlassIsland Music app (npm run tauri dev), not a web browser.",
      retryable: false,
    };
    throw unavailableError;
  }
  try {
    return await invoke<TResponse>(command, args);
  } catch (err: unknown) {
    throw normalizeAppError(err);
  }
}

export async function subscribeEvent<K extends keyof AppEventMap>(
  eventName: K,
  handler: (payload: AppEventMap[K]) => void,
): Promise<UnlistenFn> {
  return listen<AppEventMap[K]>(eventName, (event) => {
    handler(event.payload);
  });
}
