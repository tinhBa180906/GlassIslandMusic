export type AppErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "UNAUTHORIZED"
  | "RATE_LIMITED"
  | "NETWORK_ERROR"
  | "PROVIDER_ERROR"
  | "AUDIO_DEVICE_ERROR"
  | "DXGI_UNAVAILABLE"
  | "STORAGE_ERROR"
  | "INTERNAL_ERROR";

export interface AppError {
  code: AppErrorCode;
  message: string;
  retryable: boolean;
}

export interface PingResponse {
  status: "ok";
  app_version: string;
}
