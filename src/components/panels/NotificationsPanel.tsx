import { useEffect, useState } from "react";
import {
  Activity,
  BellOff,
  BellRing,
  Check,
  Copy,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import {
  clipboardWriteText,
  systemGetNotificationAccessStatus,
  systemOpenSettingsUri,
  systemRequestNotificationAccess,
  type NotificationAccessStatus,
} from "../../ipc";
import { useHudStore, useLiveActivityStore, useUiStore } from "../../store";

interface NotificationsPanelProps {
  primaryColor: string;
}

function formatRelativeTime(timestampMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 45) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

/**
 * Liquid-Glass Notification Center drawer (`NOTIFICATIONS` view).
 * Shows recent Windows toast notifications (capped at 30), live Windows privacy
 * permission status with 1-click Grant Access, 1-click Copy, and per-item / Clear All dismiss.
 */
export function NotificationsPanel({ primaryColor }: NotificationsPanelProps) {
  const notifications = useHudStore((s) => s.notifications);
  const markAllNotificationsRead = useHudStore(
    (s) => s.markAllNotificationsRead,
  );
  const dismissNotification = useHudStore((s) => s.dismissNotification);
  const clearAllNotifications = useHudStore((s) => s.clearAllNotifications);
  const liveActivities = useLiveActivityStore((s) => s.items);
  const dismissLiveActivity = useLiveActivityStore((s) => s.dismissActivity);
  const clearLiveActivities = useLiveActivityStore((s) => s.clearAll);
  const themeMode = useUiStore((s) => s.themeMode);
  const isLight = themeMode === "light";

  const [accessStatus, setAccessStatus] =
    useState<NotificationAccessStatus>("pending");
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    markAllNotificationsRead();
    void systemGetNotificationAccessStatus()
      .then((status) => setAccessStatus(status))
      .catch(() => {});

    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [markAllNotificationsRead]);

  const handleGrantAccess = () => {
    void systemRequestNotificationAccess()
      .then((next) => {
        setAccessStatus(next);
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

  const handleCopy = (id: number, title: string, body: string) => {
    const text = body ? `${title}\n${body}` : title;
    void clipboardWriteText(text)
      .then(() => {
        setCopiedId(id);
        window.setTimeout(() => {
          setCopiedId((prev) => (prev === id ? null : prev));
        }, 1500);
      })
      .catch(() => {});
  };

  return (
    <div className="flex h-full flex-col gap-2">
      {/* Header Strip: Count + Permission Status Pill + Clear All */}
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
            <BellRing className="h-3.5 w-3.5 text-sky-300" />
            <span>Notifications</span>
            <span className="rounded-full bg-white/10 px-1.5 py-0.2 font-mono text-[10px] text-white/80">
              {notifications.length}
            </span>
          </div>

          {accessStatus === "allowed" ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/25 bg-emerald-500/12 px-2 py-0.5 text-[9.5px] font-medium text-emerald-200">
              <ShieldCheck className="h-2.5 w-2.5" />
              <span>Allowed</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={handleGrantAccess}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-amber-400/35 bg-amber-500/18 px-2 py-0.5 text-[9.5px] font-semibold text-amber-100 transition-colors hover:bg-amber-500/30"
            >
              <ShieldAlert className="h-2.5 w-2.5 text-amber-300" />
              <span>Grant Access</span>
            </button>
          )}
        </div>

        {notifications.length > 0 && (
          <button
            type="button"
            onClick={clearAllNotifications}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-white/10 bg-white/[0.06] px-2.5 text-[10px] font-medium text-white/75 transition-colors hover:bg-rose-500/25 hover:text-white"
          >
            <Trash2 className="h-2.5 w-2.5" />
            <span>Clear All</span>
          </button>
        )}
      </div>

      {/* Active Live Activities Section (`FEAT-3.8.0`) */}
      {liveActivities.length > 0 && (
        <div
          className={`flex shrink-0 flex-col gap-1.5 rounded-xl border p-2 ${
            isLight
              ? "border-slate-900/10 bg-slate-900/[0.04]"
              : "border-white/10 bg-white/[0.04]"
          }`}
        >
          <div className="flex items-center justify-between">
            <span
              className={`inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide ${
                isLight ? "text-slate-700" : "text-sky-200"
              }`}
            >
              <Activity className="h-3 w-3" />
              <span>Live Activities ({liveActivities.length})</span>
            </span>
            <button
              type="button"
              onClick={() => void clearLiveActivities()}
              className={`cursor-pointer text-[9.5px] font-medium ${
                isLight
                  ? "text-slate-500 hover:text-slate-900"
                  : "text-white/55 hover:text-white"
              }`}
            >
              Clear
            </button>
          </div>
          <div className="flex max-h-[86px] flex-col gap-1 overflow-y-auto pr-0.5">
            {liveActivities.map((act) => {
              const accent =
                act.state === "success"
                  ? "#30D158"
                  : act.state === "warning"
                    ? "#FF9F0A"
                    : act.state === "error"
                      ? "#FB7185"
                      : act.accentColor ?? primaryColor;
              const pct =
                typeof act.progress === "number" && Number.isFinite(act.progress)
                  ? Math.max(0, Math.min(100, Math.round(act.progress)))
                  : null;
              return (
                <div
                  key={act.id}
                  className={`flex flex-col gap-1 rounded-lg border px-2 py-1.5 ${
                    isLight
                      ? "border-slate-900/[0.08] bg-white/75"
                      : "border-white/[0.08] bg-white/[0.045]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        style={{ backgroundColor: `${accent}24`, color: accent }}
                        className="shrink-0 rounded px-1.5 py-0.2 font-mono text-[8.5px] font-semibold uppercase"
                      >
                        {act.source}
                      </span>
                      <span
                        className={`truncate text-[10.5px] font-semibold ${
                          isLight ? "text-slate-900" : "text-white"
                        }`}
                      >
                        {act.title}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {(act.statusText || pct !== null) && (
                        <span
                          style={{ color: accent }}
                          className="font-mono text-[9.5px] font-semibold tabular-nums"
                        >
                          {act.statusText ?? `${pct}%`}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => void dismissLiveActivity(act.id)}
                        aria-label={`Dismiss ${act.title}`}
                        className={`flex h-4 w-4 cursor-pointer items-center justify-center rounded-full ${
                          isLight
                            ? "text-slate-500 hover:bg-slate-900/10 hover:text-slate-900"
                            : "text-white/55 hover:bg-white/15 hover:text-white"
                        }`}
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  </div>
                  {act.subtitle && (
                    <p
                      className={`truncate text-[9.5px] ${
                        isLight ? "text-slate-600" : "text-white/60"
                      }`}
                    >
                      {act.subtitle}
                    </p>
                  )}
                  <div
                    className={`h-1 w-full overflow-hidden rounded-full ${
                      isLight ? "bg-slate-900/10" : "bg-white/10"
                    }`}
                  >
                    <div
                      style={{
                        width: pct !== null ? `${pct}%` : "45%",
                        backgroundColor: accent,
                      }}
                      className={`h-full rounded-full ${pct === null ? "animate-pulse" : ""}`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Scrollable Notification Feed */}
      <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
        {notifications.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-white/12 bg-white/[0.025] px-4 text-center">
            <BellOff className="h-5 w-5 text-white/35" />
            <p className="text-xs font-medium text-white/75">
              All caught up
            </p>
            <p className="max-w-[300px] text-[10px] leading-relaxed text-white/45">
              {accessStatus === "allowed"
                ? "New Windows & app notifications (Zalo, Discord, Mail, Chrome, System) will appear here and on your notch."
                : "Grant Windows Notification Access above to mirror app and system notifications onto your notch."}
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {notifications.map((item) => {
              const isCopied = copiedId === item.id;
              return (
                <li
                  key={item.id}
                  className="group flex items-start justify-between gap-2 rounded-xl border border-white/[0.09] bg-white/[0.045] px-3 py-2 transition-colors hover:border-white/20 hover:bg-white/[0.08]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        style={{
                          borderColor: `${primaryColor}40`,
                          backgroundColor: `${primaryColor}1f`,
                        }}
                        className="shrink-0 rounded-full border px-1.5 py-0.2 text-[9px] font-semibold text-white/95"
                      >
                        {item.appName}
                      </span>
                      <span className="truncate text-[11px] font-semibold text-white">
                        {item.title}
                      </span>
                      <span className="ml-auto shrink-0 font-mono text-[9px] text-white/45">
                        {formatRelativeTime(item.timestampMs, nowMs)}
                      </span>
                    </div>
                    {item.body && (
                      <p className="mt-1 line-clamp-2 text-[10.5px] leading-snug text-white/72">
                        {item.body}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1 pt-0.5">
                    <button
                      type="button"
                      onClick={() => handleCopy(item.id, item.title, item.body)}
                      aria-label="Copy notification text"
                      className="flex h-6 cursor-pointer items-center gap-1 rounded-full bg-white/[0.08] px-2 text-[9.5px] font-medium text-white/80 transition-colors hover:bg-white/18 hover:text-white"
                    >
                      {isCopied ? (
                        <>
                          <Check className="h-2.5 w-2.5 text-emerald-300" />
                          <span className="text-emerald-200">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-2.5 w-2.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => dismissNotification(item.id)}
                      aria-label="Dismiss notification"
                      className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-white/50 transition-colors hover:bg-rose-500/25 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
