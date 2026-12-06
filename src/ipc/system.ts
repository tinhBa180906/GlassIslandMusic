import type { PingResponse } from "../types";
import { invokeCommand } from "./client";

export async function pingBackend(): Promise<PingResponse> {
  return invokeCommand<PingResponse>("ping");
}
