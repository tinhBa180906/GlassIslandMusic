import { useEffect, useState } from "react";
import {
  BellRing,
  Keyboard,
  LayoutGrid,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import {
  setNativeOsdReplacement,
  systemGetNotificationAccessStatus,
  systemOpenSettingsUri,
  systemRequestNotificationAccess,
  type NotificationAccessStatus,
} from "../../ipc";
import { useUiStore } from "../../store";
import { DOCK_TABS } from "../../utils/mediaSyncLogic";

/**
 * Notch Behavior, Contextual Micro-HUD Preferences & Bottom Dock Tab Customizer.
 * Every toggle persists in `uiStore` and syncs live to the Island window without restart.
 */
export function NotchHudTab() {
  const smartAutoTuck = useUiStore((s) => s.smartAutoTuck);
  const ghostClickThrough = useUiStore((s) => s.ghostClickThrough);
  const showHeaderBatteryPill = useUiStore((s) => s.showHeaderBatteryPill);
  const hudPrefs = useUiStore((s) => s.hudPrefs);
  const hiddenDockTabs = useUiStore((s) => s.hiddenDockTabs);
  const replaceNativeVolumeOsd = useUiStore((s) => s.replaceNativeVolumeOsd);
  const zeroOsdBrightnessHotkeys = useUiStore(
    (s) => s.zeroOsdBrightnessHotkeys,
  );

  const setSmartAutoTuck = useUiStore((s) => s.setSmartAutoTuck);
  const setGhostClickThrough = useUiStore((s) => s.setGhostClickThrough);
  const setShowHeaderBatteryPill = useUiStore(
    (s) => s.setShowHeaderBatteryPill,
  );
  const updateHudPref = useUiStore((s) => s.updateHudPref);
  const toggleDockTabVisibility = useUiStore((s) => s.toggleDockTabVisibility);
  const setReplaceNativeVolumeOsd = useUiStore(
    (s) => s.setReplaceNativeVolumeOsd,
  );
  const setZeroOsdBrightnessHotkeys = useUiStore(
    (s) => s.setZeroOsdBrightnessHotkeys,
  );

  const handleToggleReplaceVolumeOsd = (enabled: boolean) => {
    setReplaceNativeVolumeOsd(enabled);
    void setNativeOsdReplacement(enabled, zeroOsdBrightnessHotkeys).catch(
      () => {},
    );
  };

  const handleToggleZeroOsdBrightness = (enabled: boolean) => {
    setZeroOsdBrightnessHotkeys(enabled);
    void setNativeOsdReplacement(replaceNativeVolumeOsd, enabled).catch(
      () => {},
    );
  };

  const [notifAccess, setNotifAccess] =
    useState<NotificationAccessStatus>("pending");

  useEffect(() => {
    void systemGetNotificationAccessStatus()
      .then((status) => setNotifAccess(status))
      .catch(() => {});
  }, []);

  const handleRequestNotifAccess = () => {
    void systemRequestNotificationAccess()
      .then((next) => {
        setNotifAccess(next);
        if (next !== "allowed") {
          void systemOpenSettingsUri("ms-settings:privacy-notifications").catch(
            () => {},
          );
        }
      })
      .catch(() => {
        void systemOpenSettingsUri("ms-settings:privacy-notifications").catch(
          () => {},
        );
      });
  };

  return (
    <div className="flex flex-col gap-5 pb-8">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-white">
          Notch &amp; HUD
        </h2>
        <p className="mt-0.5 text-xs text-slate-400">
          Configure Smart Auto-Tuck, Ghost Click-Through, Circular OSDs,
          contextual action micro-HUDs, and visible Bottom Dock tabs.
        </p>
      </div>

      {/* Notch Ergonomics */}
      <section className="studio-card flex flex-col divide-y divide-white/[0.07] rounded-2xl">
        <HudToggleRow
          title="Smart Auto-Tuck on Maximized Apps"
          description="Tucks the Docked Notch into a slim 132×10 px top indicator above maximized apps."
          checked={smartAutoTuck}
          onChange={setSmartAutoTuck}
        />
        <HudToggleRow
          title="Ghost Click-Through (Hold Alt / Drag)"
          description="Fades the notch and passes clicks straight through while holding Alt (>=160 ms) or dragging (>=180 ms)."
          checked={ghostClickThrough}
          onChange={setGhostClickThrough}
        />
        <HudToggleRow
          title="Header Battery Pill"
          description="Display a compact live battery & charging indicator in the notch top status header."
          checked={showHeaderBatteryPill}
          onChange={setShowHeaderBatteryPill}
        />
      </section>

      {/* Windows System & App Notifications */}
      <section className="studio-card flex flex-col divide-y divide-white/[0.07] rounded-2xl">
        <div className="flex items-center justify-between gap-3 px-4 pt-3.5 pb-2.5">
          <div className="flex items-center gap-2">
            <BellRing className="h-4 w-4 text-sky-300" />
            <h3 className="text-sm font-medium text-white">
              Windows Notifications
            </h3>
          </div>
          <div className="flex items-center gap-2">
            {notifAccess === "allowed" ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-200">
                <ShieldCheck className="h-3 w-3" />
                <span>Allowed</span>
              </span>
            ) : (
              <>
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-amber-200">
                  <ShieldAlert className="h-3 w-3" />
                  <span>Permission Required</span>
                </span>
                <button
                  type="button"
                  onClick={handleRequestNotifAccess}
                  className="cursor-pointer rounded-full bg-sky-500/25 px-2.5 py-0.5 text-[10px] font-semibold text-sky-100 ring-1 ring-sky-400/40 transition-colors hover:bg-sky-500/35"
                >
                  Grant Permission
                </button>
              </>
            )}
          </div>
        </div>
        <HudToggleRow
          title="Show Windows & App Notifications on Notch"
          description="Display live toast notifications from Zalo, Discord, Messenger, Mail, Browsers, and Windows System on the notch and Notification Center."
          checked={hudPrefs.notificationsEnabled}
          onChange={(v) => updateHudPref("notificationsEnabled", v)}
        />
      </section>

      {/* Native System OSD Replacement */}
      <section className="studio-card flex flex-col divide-y divide-white/[0.07] rounded-2xl">
        <div className="flex items-center gap-2 px-4 pt-3.5 pb-2.5">
          <Keyboard className="h-4 w-4 text-sky-300" />
          <div>
            <h3 className="text-sm font-medium text-white">
              Native System OSD Replacement
            </h3>
            <p className="text-[11px] text-slate-400">
              On-demand keyboard hook — completely unhooked when both toggles
              are OFF.
            </p>
          </div>
        </div>
        <HudToggleRow
          title="Replace Default Windows Volume OSD"
          description="Intercept hardware volume keys so only GlassIsland shows the volume HUD (suppresses the default Windows volume popup)."
          checked={replaceNativeVolumeOsd}
          onChange={handleToggleReplaceVolumeOsd}
        />
        <HudToggleRow
          title="Zero-OSD Brightness Shortcuts (Ctrl + Alt + ↑ / ↓)"
          description="Adjust display brightness smoothly with GlassIsland HUD without triggering the default Windows brightness popup. (Hardware Fn+Brightness keys are handled by laptop BIOS/ACPI.)"
          checked={zeroOsdBrightnessHotkeys}
          onChange={handleToggleZeroOsdBrightness}
        />
      </section>

      {/* Circular OSD & Action Micro-HUDs */}
      <section className="studio-card flex flex-col divide-y divide-white/[0.07] rounded-2xl">
        <div className="flex items-center gap-2 px-4 pt-3.5 pb-2.5">
          <BellRing className="h-4 w-4 text-sky-300" />
          <h3 className="text-sm font-medium text-white">
            Circular OSDs &amp; Action Micro-HUDs
          </h3>
        </div>
        <HudToggleRow
          title="Circular Volume & Brightness OSDs"
          description="Show animated circular ring gauges when adjusting system volume or display brightness."
          checked={hudPrefs.osdVolumeBrightnessEnabled}
          onChange={(v) => updateHudPref("osdVolumeBrightnessEnabled", v)}
        />
        <HudToggleRow
          title="Action Micro-HUDs (Master)"
          description="Temporarily reveal contextual notch pills for OS actions and in-app tools."
          checked={hudPrefs.hudActionsEnabled}
          onChange={(v) => updateHudPref("hudActionsEnabled", v)}
        />
        {hudPrefs.hudActionsEnabled && (
          <>
            <div className="bg-white/[0.02] px-4 py-2 text-[10px] font-semibold tracking-wider uppercase text-sky-300/80">
              Laptop &amp; Hardware
            </div>
            <HudToggleRow
              title="Airplane Mode"
              description="Show ON/OFF pill whenever Windows Airplane Mode toggles."
              checked={hudPrefs.hudAirplaneEnabled}
              onChange={(v) => updateHudPref("hudAirplaneEnabled", v)}
            />
            <HudToggleRow
              title="Audio Output Device"
              description="Show Headphones, Bluetooth Earbuds, or Speakers when default audio output switches."
              checked={hudPrefs.hudAudioDeviceEnabled}
              onChange={(v) => updateHudPref("hudAudioDeviceEnabled", v)}
            />
            <HudToggleRow
              title="Network & Battery Saver"
              description="Show Wi-Fi / Ethernet connection updates and Windows Battery Saver ON/OFF."
              checked={hudPrefs.hudNetworkBatterySaverEnabled}
              onChange={(v) =>
                updateHudPref("hudNetworkBatterySaverEnabled", v)
              }
            />
            <HudToggleRow
              title="Caps Lock & Num Lock"
              description="Show ON/OFF pill whenever Caps Lock or Num Lock toggles."
              checked={hudPrefs.hudCapslockEnabled}
              onChange={(v) => updateHudPref("hudCapslockEnabled", v)}
            />
            <HudToggleRow
              title="Charger Plugged / Unplugged"
              description="Show charging status and circular battery ring when connecting or disconnecting AC power."
              checked={hudPrefs.hudPowerEnabled}
              onChange={(v) => updateHudPref("hudPowerEnabled", v)}
            />
            <div className="bg-white/[0.02] px-4 py-2 text-[10px] font-semibold tracking-wider uppercase text-violet-300/80">
              Tools &amp; Productivity
            </div>
            <HudToggleRow
              title="Copy & OCR Notifications"
              description="Show a sleek preview pill when copying text, images, files, or extracting OCR text."
              checked={hudPrefs.hudCopyEnabled}
              onChange={(v) => updateHudPref("hudCopyEnabled", v)}
            />
            <HudToggleRow
              title="Capture & Color Eyedropper"
              description="Show confirmation pills for screenshots and sampled #HEX colors."
              checked={hudPrefs.hudCaptureEnabled}
              onChange={(v) => updateHudPref("hudCaptureEnabled", v)}
            />
            <HudToggleRow
              title="File Shelf & App Launch"
              description="Show confirmation pills when staging files on Shelf or launching pinned apps."
              checked={hudPrefs.hudShelfAppsEnabled}
              onChange={(v) => updateHudPref("hudShelfAppsEnabled", v)}
            />
          </>
        )}
      </section>

      {/* Customize Bottom Dock Tabs */}
      <section className="studio-card rounded-2xl p-4">
        <div className="flex items-center gap-2">
          <LayoutGrid className="h-4 w-4 text-violet-300" />
          <div>
            <h3 className="text-sm font-medium text-white">
              Customize Bottom Dock Tabs
            </h3>
            <p className="text-[11px] text-slate-400">
              Show or hide tabs in the notch Bottom Dock. Music always stays
              enabled.
            </p>
          </div>
        </div>

        <div className="mt-3.5 flex flex-wrap gap-2">
          {DOCK_TABS.map((tab) => {
            const isLocked = tab.id === "MUSIC";
            const visible = isLocked || !hiddenDockTabs.includes(tab.id);
            return (
              <button
                key={tab.id}
                type="button"
                disabled={isLocked}
                onClick={() => toggleDockTabVisibility(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all ${
                  isLocked
                    ? "cursor-default border-sky-400/35 bg-sky-500/15 text-sky-100"
                    : visible
                      ? "cursor-pointer border-violet-300/40 bg-white/[0.1] text-white hover:bg-white/[0.15]"
                      : "cursor-pointer border-white/[0.08] bg-white/[0.02] text-slate-400 line-through hover:bg-white/[0.06]"
                }`}
              >
                {isLocked && <Lock className="h-3 w-3 text-sky-300" />}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function HudToggleRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-5 py-3.5">
      <div className="min-w-0">
        <p className="text-[12.5px] font-medium text-white">{title}</p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
          {description}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ${
          checked ? "bg-[#4F6AF5]" : "bg-white/15 hover:bg-white/20"
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.4)] transition-transform duration-200 ${
            checked ? "translate-x-[18px]" : "translate-x-0.5"
          }`}
        />
      </button>
    </div>
  );
}
