import type { SearchResult, SearchUnifiedRequest } from "../types";
import { invokeCommand } from "./client";

export async function searchUnified(
  request: SearchUnifiedRequest,
): Promise<SearchResult> {
  return invokeCommand<
    SearchResult,
    {
      query: string;
      providers?: SearchUnifiedRequest["providers"];
      limit_per_provider?: number;
    }
  >("search_unified", {
    query: request.query,
    providers: request.providers,
    limit_per_provider: request.limit_per_provider,
  });
}
