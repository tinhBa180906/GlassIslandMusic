//! DXGI Desktop Duplication ROI capture and adaptive luminance pipeline (`FR-B01`, `FR-B03`).

pub mod dxgi_capture;
pub mod luminance;

pub use dxgi_capture::{DxgiCaptureController, DxgiSink, DxgiSubscribeStatus};
pub use luminance::{
    compute_clamped_roi, compute_fast_frame_hash, compute_perceptual_luminance_rgba,
    downsample_bgra_to_rgba_280x140, CaptureCadenceController, RoiCropRect, DXGI_PACKET_BYTES,
    DXGI_RGBA_BYTES, DXGI_TARGET_HEIGHT, DXGI_TARGET_WIDTH,
};
