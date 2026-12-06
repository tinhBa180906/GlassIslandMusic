import { invoke } from "@tauri-apps/api/core";
import type { PingResponse } from "../types/ipc";

export async function pingBackend(): Promise<PingResponse> {
  return invoke<PingResponse>("ping");
}
