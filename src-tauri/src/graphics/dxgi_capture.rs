//! DXGI Desktop Duplication ROI capture worker (`FR-B01`, `FR-B03`, `NFR-02`, `NFR-04`, `NFR-05`).
//!
//! Captures strictly the physical screen ROI directly behind the `"island"` window using a
//! single reusable `D3D11_USAGE_STAGING` texture and a single pre-allocated `156,808`-byte
//! packet buffer. Pauses with zero DXGI syscalls whenever `should_pause_dxgi()` is true,
//! `glass_mode == Eco`, or no frontend subscriber is attached.

use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, InvokeResponseBody};
use tokio_util::sync::CancellationToken;

/// Status returned to the frontend when subscribing to `dxgi_frame_channel`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct DxgiSubscribeStatus {
    pub supported: bool,
    pub active: bool,
}

/// Callback type for in-process DXGI binary frame consumers (e.g. unit tests).
pub type DxgiFrameCallback = Box<dyn Fn(&[u8]) + Send>;

/// Active consumer sink for `156,808`-byte binary DXGI frames.
pub enum DxgiSink {
    TauriChannel(Channel<InvokeResponseBody>),
    Callback(DxgiFrameCallback),
}

/// Manages the DXGI Desktop Duplication ROI capture worker and binary channel subscriber.
pub struct DxgiCaptureController {
    is_supported: bool,
    sink: Arc<Mutex<Option<DxgiSink>>>,
    worker_handle: Mutex<Option<JoinHandle<()>>>,
}

impl DxgiCaptureController {
    /// Creates an idle/no-op controller (used when DXGI is unsupported or in deterministic tests).
    pub fn new_noop(is_supported: bool, cancel: CancellationToken) -> Arc<Self> {
        let sink = Arc::new(Mutex::new(None));
        let worker_handle = std::thread::Builder::new()
            .name("dxgi-roi-idle".to_owned())
            .spawn(move || {
                while !cancel.is_cancelled() {
                    std::thread::sleep(Duration::from_millis(25));
                }
            })
            .ok();

        Arc::new(Self {
            is_supported,
            sink,
            worker_handle: Mutex::new(worker_handle),
        })
    }

    pub fn is_supported(&self) -> bool {
        self.is_supported
    }

    pub fn has_subscriber(&self) -> bool {
        self.sink.lock().map(|g| g.is_some()).unwrap_or(false)
    }

    pub fn subscribe_channel(&self, channel: Channel<InvokeResponseBody>) -> DxgiSubscribeStatus {
        if !self.is_supported {
            return DxgiSubscribeStatus {
                supported: false,
                active: false,
            };
        }
        if let Ok(mut guard) = self.sink.lock() {
            *guard = Some(DxgiSink::TauriChannel(channel));
        }
        DxgiSubscribeStatus {
            supported: true,
            active: true,
        }
    }

    pub fn subscribe_callback(&self, cb: DxgiFrameCallback) -> DxgiSubscribeStatus {
        if !self.is_supported {
            return DxgiSubscribeStatus {
                supported: false,
                active: false,
            };
        }
        if let Ok(mut guard) = self.sink.lock() {
            *guard = Some(DxgiSink::Callback(cb));
        }
        DxgiSubscribeStatus {
            supported: true,
            active: true,
        }
    }

    pub fn unsubscribe(&self) {
        if let Ok(mut guard) = self.sink.lock() {
            *guard = None;
        }
    }

    /// Joins the capture worker thread cleanly after `CancellationToken::cancel()`.
    pub fn join_for_shutdown(&self) {
        if let Ok(mut guard) = self.worker_handle.lock() {
            if let Some(handle) = guard.take() {
                let _ = handle.join();
            }
        }
    }
}

#[cfg(target_os = "windows")]
mod windows_dxgi {
    use std::sync::{Arc, Mutex, RwLock};
    use std::time::{Duration, Instant};

    use tauri::ipc::InvokeResponseBody;
    use tauri::{AppHandle, Emitter};
    use tokio_util::sync::CancellationToken;
    use tracing::{debug, info, warn};
    use windows::core::Interface;
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_UNKNOWN;
    use windows::Win32::Graphics::Direct3D11::{
        D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D, D3D11_BOX,
        D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAPPED_SUBRESOURCE,
        D3D11_MAP_READ, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
    };
    use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIAdapter, IDXGIAdapter1, IDXGIFactory1, IDXGIOutput1,
        IDXGIOutputDuplication, DXGI_ERROR_ACCESS_LOST, DXGI_ERROR_WAIT_TIMEOUT,
        DXGI_OUTDUPL_FRAME_INFO,
    };

    use super::{DxgiCaptureController, DxgiSink};
    use crate::core::{
        pack_dxgi_header, CoreError, EventSeverity, GlassMode, IslandSystemEvent, SystemEventType,
        DXGI_DEFAULT_HEIGHT, DXGI_DEFAULT_WIDTH, DXGI_HEADER_BYTES, EVENT_ISLAND_SYSTEM,
    };
    use crate::graphics::luminance::{
        compute_clamped_roi, compute_fast_frame_hash, downsample_bgra_to_rgba_280x140,
        CaptureCadenceController, RoiCropRect, DXGI_PACKET_BYTES, STATIC_CAPTURE_INTERVAL_MS,
    };
    use crate::platform::windows::runtime_flags::PlatformRuntimeFlags;
    use crate::platform::windows::win32_window::{
        get_window_physical_bounds, hwnd_from_raw, query_windows_build_number,
        set_exclude_from_capture, supports_wda_exclude_from_capture, MIN_WDA_EXCLUDE_BUILD,
    };

    struct DxgiSession {
        device: ID3D11Device,
        context: ID3D11DeviceContext,
        duplication: IDXGIOutputDuplication,
        output_rect: RECT,
        staging: Option<(ID3D11Texture2D, u32, u32)>,
    }

    enum CaptureStep {
        Emitted(u64),
        Timeout,
        AccessLost,
        OutputChanged,
        TransientError(String),
    }

    impl DxgiCaptureController {
        /// Starts the Windows DXGI Desktop Duplication ROI capture controller.
        ///
        /// Enforces the Windows 10 Build `>= 19041` gate (`RSK-04`) and applies
        /// `WDA_EXCLUDEFROMCAPTURE` (`FR-B01`) before spawning the capture thread.
        pub fn start_windows(
            app_handle: AppHandle,
            hwnd_raw: isize,
            runtime_flags: Arc<PlatformRuntimeFlags>,
            glass_mode: Arc<RwLock<GlassMode>>,
            cancel: CancellationToken,
        ) -> Arc<Self> {
            let build = query_windows_build_number();
            if !supports_wda_exclude_from_capture(build) {
                warn!(
                    build,
                    min_build = MIN_WDA_EXCLUDE_BUILD,
                    "Windows build does not support WDA_EXCLUDEFROMCAPTURE; forcing Eco Mode"
                );
                if let Ok(mut guard) = glass_mode.write() {
                    *guard = GlassMode::Eco;
                }
                emit_fallback_event(
                    &app_handle,
                    "Liquid Glass requires Windows 10 Build 19041+; using Eco Mode",
                );
                return Arc::new(Self {
                    is_supported: false,
                    sink: Arc::new(Mutex::new(None)),
                    worker_handle: Mutex::new(None),
                });
            }

            if let Err(err) = set_exclude_from_capture(hwnd_from_raw(hwnd_raw), true) {
                warn!(
                    error = %err,
                    "SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE) failed; falling back to Eco Mode"
                );
                if let Ok(mut guard) = glass_mode.write() {
                    *guard = GlassMode::Eco;
                }
                emit_fallback_event(
                    &app_handle,
                    "Unable to exclude overlay from capture; using Eco Mode",
                );
                return Arc::new(Self {
                    is_supported: false,
                    sink: Arc::new(Mutex::new(None)),
                    worker_handle: Mutex::new(None),
                });
            }

            let sink = Arc::new(Mutex::new(None));
            let worker_sink = Arc::clone(&sink);

            let worker_handle = std::thread::Builder::new()
                .name("dxgi-roi-capture".to_owned())
                .spawn(move || {
                    dxgi_worker_loop(
                        app_handle,
                        hwnd_raw,
                        runtime_flags,
                        glass_mode,
                        worker_sink,
                        cancel,
                    );
                })
                .ok();

            info!(build, "DXGI ROI capture controller initialized");
            Arc::new(Self {
                is_supported: true,
                sink,
                worker_handle: Mutex::new(worker_handle),
            })
        }
    }

    fn emit_fallback_event(app_handle: &AppHandle, message: &str) {
        let _ = app_handle.emit(
            EVENT_ISLAND_SYSTEM,
            IslandSystemEvent {
                kind: SystemEventType::GlassModeFallback,
                message: Some(message.to_owned()),
                severity: Some(EventSeverity::Warn),
            },
        );
    }

    fn is_eco_mode(glass_mode: &Arc<RwLock<GlassMode>>) -> bool {
        glass_mode
            .read()
            .map(|g| *g == GlassMode::Eco)
            .unwrap_or(true)
    }

    fn has_active_sink(sink: &Arc<Mutex<Option<DxgiSink>>>) -> bool {
        sink.lock().map(|g| g.is_some()).unwrap_or(false)
    }

    fn sleep_interruptible(total_ms: u64, cancel: &CancellationToken) {
        let mut remaining = total_ms;
        while remaining > 0 && !cancel.is_cancelled() {
            let chunk = remaining.min(50);
            std::thread::sleep(Duration::from_millis(chunk));
            remaining -= chunk;
        }
    }

    fn dxgi_worker_loop(
        app_handle: AppHandle,
        hwnd_raw: isize,
        runtime_flags: Arc<PlatformRuntimeFlags>,
        glass_mode: Arc<RwLock<GlassMode>>,
        sink: Arc<Mutex<Option<DxgiSink>>>,
        cancel: CancellationToken,
    ) {
        let mut packet_buf = vec![0u8; DXGI_PACKET_BYTES];
        let mut cadence = CaptureCadenceController::new();
        let mut session: Option<DxgiSession> = None;
        let mut backoff_ms: u64 = 1_000;
        let mut fallback_emitted = false;

        while !cancel.is_cancelled() {
            // Pause gate: 0 DXGI syscalls when hidden, locked, battery saver, Eco Mode, or no subscriber.
            if runtime_flags.should_pause_dxgi()
                || is_eco_mode(&glass_mode)
                || !has_active_sink(&sink)
            {
                if session.is_some() {
                    debug!("Pausing DXGI ROI capture and releasing duplication handle");
                    session = None;
                    cadence.reset();
                }
                sleep_interruptible(100, &cancel);
                continue;
            }

            if session.is_none() {
                match init_dxgi_session(hwnd_raw) {
                    Ok(new_session) => {
                        debug!("DXGI Desktop Duplication session acquired");
                        session = Some(new_session);
                        backoff_ms = 1_000;
                        fallback_emitted = false;
                        cadence.reset();
                    }
                    Err(err) => {
                        warn!(error = %err, backoff_ms, "DXGI duplication init failed; backing off");
                        if !fallback_emitted {
                            emit_fallback_event(
                                &app_handle,
                                "Desktop capture unavailable; fading to Eco Mode",
                            );
                            fallback_emitted = true;
                        }
                        sleep_interruptible(backoff_ms, &cancel);
                        backoff_ms = (backoff_ms * 2).min(4_000);
                        continue;
                    }
                }
            }

            let step = if let Some(active_session) = session.as_mut() {
                capture_and_pack_roi(
                    active_session,
                    hwnd_raw,
                    &mut packet_buf,
                    &mut cadence,
                    &sink,
                )
            } else {
                continue;
            };

            match step {
                CaptureStep::Emitted(interval_ms) => {
                    sleep_interruptible(interval_ms, &cancel);
                }
                CaptureStep::Timeout => {
                    sleep_interruptible(STATIC_CAPTURE_INTERVAL_MS, &cancel);
                }
                CaptureStep::OutputChanged => {
                    debug!("Island moved to another output; re-initializing DXGI duplication");
                    session = None;
                    cadence.reset();
                    sleep_interruptible(50, &cancel);
                }
                CaptureStep::AccessLost => {
                    warn!(
                        "DXGI_ERROR_ACCESS_LOST; releasing duplication and notifying Eco fallback"
                    );
                    session = None;
                    cadence.reset();
                    if !fallback_emitted {
                        emit_fallback_event(
                            &app_handle,
                            "Desktop session changed; temporarily using Eco Mode",
                        );
                        fallback_emitted = true;
                    }
                    sleep_interruptible(backoff_ms, &cancel);
                    backoff_ms = (backoff_ms * 2).min(4_000);
                }
                CaptureStep::TransientError(msg) => {
                    debug!(error = %msg, "Transient DXGI frame capture error");
                    sleep_interruptible(100, &cancel);
                }
            }
        }

        // Explicitly drop COM objects before thread exit.
        drop(session);
        info!("DXGI ROI capture worker exited cleanly");
    }

    fn init_dxgi_session(hwnd_raw: isize) -> Result<DxgiSession, CoreError> {
        let (win_x, win_y, win_w, win_h) = get_window_physical_bounds(hwnd_from_raw(hwnd_raw))?;
        let center_x = win_x + win_w / 2;
        let center_y = win_y + win_h / 2;

        // SAFETY: `CreateDXGIFactory1` creates a read-only DXGI 1.1 factory to enumerate all
        // GPU adapters (iGPU + dGPU on hybrid laptops, `RSK-09`) and their attached outputs.
        let factory: IDXGIFactory1 = unsafe { CreateDXGIFactory1() }
            .map_err(|err| CoreError::Dxgi(format!("CreateDXGIFactory1 failed: {err}")))?;

        let mut chosen: Option<(IDXGIAdapter1, IDXGIOutput1, RECT)> = None;
        let mut fallback_first: Option<(IDXGIAdapter1, IDXGIOutput1, RECT)> = None;

        for adapter_idx in 0u32..16 {
            // SAFETY: `factory` is valid; `EnumAdapters1` returns `DXGI_ERROR_NOT_FOUND` at end.
            let Ok(adapter) = (unsafe { factory.EnumAdapters1(adapter_idx) }) else {
                break;
            };
            for output_idx in 0u32..16 {
                // SAFETY: `adapter` is valid; `EnumOutputs` returns `DXGI_ERROR_NOT_FOUND` at end.
                let Ok(output) = (unsafe { adapter.EnumOutputs(output_idx) }) else {
                    break;
                };
                // SAFETY: `output` is a valid COM interface returned by `EnumOutputs`.
                let Ok(desc) = (unsafe { output.GetDesc() }) else {
                    continue;
                };
                let Ok(output1) = output.cast::<IDXGIOutput1>() else {
                    continue;
                };
                let r = desc.DesktopCoordinates;
                if fallback_first.is_none() {
                    fallback_first = Some((adapter.clone(), output1.clone(), r));
                }
                if center_x >= r.left
                    && center_x < r.right
                    && center_y >= r.top
                    && center_y < r.bottom
                {
                    chosen = Some((adapter, output1, r));
                    break;
                }
            }
            if chosen.is_some() {
                break;
            }
        }

        let (owning_adapter, output1, output_rect) = chosen
            .or(fallback_first)
            .ok_or_else(|| CoreError::Dxgi("No DXGI output found on any adapter".to_owned()))?;

        let base_adapter: IDXGIAdapter = owning_adapter
            .cast()
            .map_err(|err| CoreError::Dxgi(format!("Cast IDXGIAdapter failed: {err}")))?;

        let mut device_opt: Option<ID3D11Device> = None;
        let mut context_opt: Option<ID3D11DeviceContext> = None;

        // SAFETY: Passing a non-null `IDXGIAdapter` with `D3D_DRIVER_TYPE_UNKNOWN` creates the
        // D3D11 device on the exact GPU owning `output1` (fixes hybrid iGPU+dGPU `DuplicateOutput`).
        unsafe {
            D3D11CreateDevice(
                Some(&base_adapter),
                D3D_DRIVER_TYPE_UNKNOWN,
                windows::Win32::Foundation::HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device_opt),
                None,
                Some(&mut context_opt),
            )
        }
        .map_err(|err| CoreError::Dxgi(format!("D3D11CreateDevice failed: {err}")))?;

        let device = device_opt
            .ok_or_else(|| CoreError::Dxgi("D3D11CreateDevice returned null device".to_owned()))?;
        let context = context_opt
            .ok_or_else(|| CoreError::Dxgi("D3D11CreateDevice returned null context".to_owned()))?;

        // SAFETY: `output1` and `device` belong to the exact same `owning_adapter`.
        let duplication = unsafe { output1.DuplicateOutput(&device) }
            .map_err(|err| CoreError::Dxgi(format!("DuplicateOutput failed: {err}")))?;

        Ok(DxgiSession {
            device,
            context,
            duplication,
            output_rect,
            staging: None,
        })
    }

    fn ensure_staging_texture(
        session: &mut DxgiSession,
        roi: RoiCropRect,
    ) -> Result<ID3D11Texture2D, CoreError> {
        if let Some((tex, w, h)) = &session.staging {
            if *w == roi.width && *h == roi.height {
                return Ok(tex.clone());
            }
        }

        let desc = D3D11_TEXTURE2D_DESC {
            Width: roi.width,
            Height: roi.height,
            MipLevels: 1,
            ArraySize: 1,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            Usage: D3D11_USAGE_STAGING,
            BindFlags: 0,
            CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
            MiscFlags: 0,
        };

        let mut staging_opt: Option<ID3D11Texture2D> = None;
        // SAFETY: `session.device` is valid and `desc` specifies a valid CPU-readable staging texture.
        unsafe {
            session
                .device
                .CreateTexture2D(&desc, None, Some(&mut staging_opt))
        }
        .map_err(|err| CoreError::Dxgi(format!("CreateTexture2D(STAGING) failed: {err}")))?;

        let tex = staging_opt
            .ok_or_else(|| CoreError::Dxgi("CreateTexture2D returned null texture".to_owned()))?;
        session.staging = Some((tex.clone(), roi.width, roi.height));
        Ok(tex)
    }

    fn capture_and_pack_roi(
        session: &mut DxgiSession,
        hwnd_raw: isize,
        packet_buf: &mut [u8],
        cadence: &mut CaptureCadenceController,
        sink: &Arc<Mutex<Option<DxgiSink>>>,
    ) -> CaptureStep {
        let Ok((win_x, win_y, win_w, win_h)) = get_window_physical_bounds(hwnd_from_raw(hwnd_raw))
        else {
            return CaptureStep::TransientError("GetWindowRect failed".to_owned());
        };

        let out_w = (session.output_rect.right - session.output_rect.left).max(0) as u32;
        let out_h = (session.output_rect.bottom - session.output_rect.top).max(0) as u32;
        let Some(roi) = compute_clamped_roi(
            win_x,
            win_y,
            win_w,
            win_h,
            session.output_rect.left,
            session.output_rect.top,
            out_w,
            out_h,
        ) else {
            return CaptureStep::OutputChanged;
        };

        let staging = match ensure_staging_texture(session, roi) {
            Ok(t) => t,
            Err(err) => return CaptureStep::TransientError(err.to_string()),
        };

        let mut frame_info = DXGI_OUTDUPL_FRAME_INFO::default();
        let mut resource_opt = None;

        // SAFETY: `session.duplication` is live; `frame_info` and `resource_opt` are stack out-params.
        let acquire_res = unsafe {
            session
                .duplication
                .AcquireNextFrame(16, &mut frame_info, &mut resource_opt)
        };

        if let Err(err) = acquire_res {
            let code = err.code();
            if code == DXGI_ERROR_WAIT_TIMEOUT {
                return CaptureStep::Timeout;
            }
            if code == DXGI_ERROR_ACCESS_LOST {
                return CaptureStep::AccessLost;
            }
            return CaptureStep::TransientError(format!("AcquireNextFrame failed: {err}"));
        }

        let Some(desktop_resource) = resource_opt else {
            // SAFETY: Frame was acquired above; release it immediately before returning.
            let _ = unsafe { session.duplication.ReleaseFrame() };
            return CaptureStep::Timeout;
        };

        let desktop_tex: ID3D11Texture2D = match desktop_resource.cast() {
            Ok(t) => t,
            Err(err) => {
                // SAFETY: Frame was acquired above; release it on cast error.
                let _ = unsafe { session.duplication.ReleaseFrame() };
                return CaptureStep::TransientError(format!("Cast ID3D11Texture2D failed: {err}"));
            }
        };

        let src_box = D3D11_BOX {
            left: roi.src_x,
            top: roi.src_y,
            front: 0,
            right: roi.src_x + roi.width,
            bottom: roi.src_y + roi.height,
            back: 1,
        };

        // SAFETY: `src_box` is strictly clamped within `[0..out_w) x [0..out_h)` and matches
        // the `staging` texture dimensions (`roi.width x roi.height`).
        unsafe {
            session.context.CopySubresourceRegion(
                &staging,
                0,
                0,
                0,
                0,
                &desktop_tex,
                0,
                Some(&src_box),
            );
        }

        // Release desktop resource & DXGI frame before CPU map/downsample to minimize DWM hold time.
        drop(desktop_tex);
        drop(desktop_resource);
        // SAFETY: Matches the successful `AcquireNextFrame` call above.
        let _ = unsafe { session.duplication.ReleaseFrame() };

        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        // SAFETY: `staging` is a CPU-readable `D3D11_USAGE_STAGING` texture; we unmap immediately below.
        let map_res = unsafe {
            session
                .context
                .Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
        };
        if let Err(err) = map_res {
            return CaptureStep::TransientError(format!("ID3D11DeviceContext::Map failed: {err}"));
        }

        let row_pitch = mapped.RowPitch as usize;
        let total_src_bytes = row_pitch.saturating_mul(roi.height as usize);
        let downsample_res = if mapped.pData.is_null() || total_src_bytes == 0 {
            Err(CoreError::Dxgi("Mapped staging pointer is null".to_owned()))
        } else {
            // SAFETY: `mapped.pData` is valid for `row_pitch * roi.height` bytes until `Unmap`
            // is called directly below on the same thread.
            let src_slice =
                unsafe { std::slice::from_raw_parts(mapped.pData.cast::<u8>(), total_src_bytes) };
            downsample_bgra_to_rgba_280x140(
                src_slice,
                roi.width as usize,
                roi.height as usize,
                row_pitch,
                &mut packet_buf[DXGI_HEADER_BYTES..],
            )
        };

        // SAFETY: Always unmap immediately after reading the staging texture.
        unsafe {
            session.context.Unmap(&staging, 0);
        }

        if let Err(err) = downsample_res {
            return CaptureStep::TransientError(err.to_string());
        }

        let rgba = &packet_buf[DXGI_HEADER_BYTES..];
        let hash = compute_fast_frame_hash(rgba);
        let luminance = cadence.update_luminance_if_due(Instant::now(), rgba);
        let interval_ms = cadence.next_interval_ms(hash);

        let header = pack_dxgi_header(DXGI_DEFAULT_WIDTH, DXGI_DEFAULT_HEIGHT, luminance);
        packet_buf[..DXGI_HEADER_BYTES].copy_from_slice(&header);

        let mut detach = false;
        if let Ok(guard) = sink.lock() {
            match guard.as_ref() {
                Some(DxgiSink::TauriChannel(ch)) => {
                    if ch
                        .send(InvokeResponseBody::Raw(packet_buf.to_vec()))
                        .is_err()
                    {
                        detach = true;
                    }
                }
                Some(DxgiSink::Callback(cb)) => {
                    cb(packet_buf);
                }
                None => {}
            }
        }
        if detach {
            if let Ok(mut guard) = sink.lock() {
                *guard = None;
            }
        }

        CaptureStep::Emitted(interval_ms)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn controller_shuts_down_cleanly_on_cancellation_token() {
        let cancel = CancellationToken::new();
        let ctrl = DxgiCaptureController::new_noop(true, cancel.clone());
        assert!(ctrl.is_supported());
        assert!(!ctrl.has_subscriber());

        let status = ctrl.subscribe_callback(Box::new(|_bytes| {}));
        assert_eq!(
            status,
            DxgiSubscribeStatus {
                supported: true,
                active: true,
            }
        );
        assert!(ctrl.has_subscriber());

        ctrl.unsubscribe();
        assert!(!ctrl.has_subscriber());

        cancel.cancel();
        ctrl.join_for_shutdown();
    }

    #[test]
    fn unsupported_controller_rejects_subscriptions_cleanly() {
        let cancel = CancellationToken::new();
        let ctrl = DxgiCaptureController::new_noop(false, cancel.clone());
        assert!(!ctrl.is_supported());

        let status = ctrl.subscribe_callback(Box::new(|_bytes| {}));
        assert_eq!(
            status,
            DxgiSubscribeStatus {
                supported: false,
                active: false,
            }
        );
        assert!(!ctrl.has_subscriber());

        cancel.cancel();
        ctrl.join_for_shutdown();
    }
}
