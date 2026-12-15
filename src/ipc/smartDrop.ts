import { invokeCommand } from "./client";

export interface SmartDropFileInfo {
  path: string;
  fileName: string;
  extension: string;
  sizeBytes: number;
  isImage: boolean;
}

export interface SmartDropFileResult {
  inputPath: string;
  outputPath: string;
  fileName: string;
  inputBytes: number;
  outputBytes: number;
}

export interface SmartDropBatchResult {
  outputs: SmartDropFileResult[];
  totalInputBytes: number;
  totalOutputBytes: number;
  savedPercent: number;
  outputDir: string;
}

export interface ContextStateEvent {
  foregroundExe: string;
  isFullscreen: boolean;
  isSilentBarWindow: boolean;
  isIdeActive: boolean;
}

export type SmartDropTargetFormat = "png" | "webp" | "jpeg";

export async function smartDropInspectFiles(
  paths: string[],
): Promise<SmartDropFileInfo[]> {
  return invokeCommand<SmartDropFileInfo[], { paths: string[] }>(
    "smart_drop_inspect_files",
    { paths },
  );
}

export async function smartDropCompressImages(
  paths: string[],
  quality: number,
): Promise<SmartDropBatchResult> {
  return invokeCommand<
    SmartDropBatchResult,
    { paths: string[]; quality: number }
  >("smart_drop_compress_images", { paths, quality });
}

export async function smartDropConvertImages(
  paths: string[],
  targetFormat: SmartDropTargetFormat,
): Promise<SmartDropBatchResult> {
  return invokeCommand<
    SmartDropBatchResult,
    { paths: string[]; target_format: SmartDropTargetFormat }
  >("smart_drop_convert_images", { paths, target_format: targetFormat });
}

export async function smartDropMergeImagesToPdf(
  paths: string[],
  outputName?: string | null,
): Promise<SmartDropBatchResult> {
  return invokeCommand<
    SmartDropBatchResult,
    { paths: string[]; output_name: string | null }
  >("smart_drop_merge_images_to_pdf", {
    paths,
    output_name: outputName ?? null,
  });
}

export async function smartDropRevealInExplorer(path: string): Promise<void> {
  return invokeCommand<void, { path: string }>(
    "smart_drop_reveal_in_explorer",
    { path },
  );
}
