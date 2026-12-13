"use client";

import React, { useState } from "react";
import type { UserProfile } from "@/types";
import {
  Compass,
  LayoutDashboard,
  Radio,
  History,
  Layers,
  GitFork,
  Bookmark,
  Kanban,
  User,
  Search,
  Menu,
  X,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Lock,
  Unlock,
  Network,
  Bell,
} from "lucide-react";

export type NavTab =
  | "overview"
  | "feed"
  | "historical"
  | "intersections"
  | "graph"
  | "discover"
  | "scenarios"
  | "saved"
  | "tracker"
  | "profile";

interface AppShellProps {
  currentTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  profile: UserProfile;
  savedCount: number;
  onOpenSearch: () => void;
  dataMode: "auto" | "live" | "demo";
  activeOrigin: "live" | "cached" | "demo";
  onChangeDataMode: (mode: "live" | "demo") => void;
  lastSyncedAt: string | null;
  sourceHealthSummary: { total: number; healthy: number; degraded: number; failing: number };
  isSyncing: boolean;
  onTriggerSync: () => void;
  authRequired?: boolean;
  isAuthenticated?: boolean;
  onOpenAuthModal?: () => void;
  unreadNotificationsCount?: number;
  onOpenNotifications?: () => void;
  children: React.ReactNode;
}

export function AppShell({
  currentTab,
  onSelectTab,
  profile,
  savedCount,
  onOpenSearch,
  dataMode,
  activeOrigin,
  onChangeDataMode,
  lastSyncedAt,
  sourceHealthSummary,
  isSyncing,
  onTriggerSync,
  authRequired = false,
  isAuthenticated = true,
  onOpenAuthModal,
  unreadNotificationsCount = 0,
  onOpenNotifications,
  children,
}: AppShellProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string | number;
  }> = [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "feed", label: "Intelligence Feed", icon: Radio },
    { id: "historical", label: "Historical Intelligence", icon: History },
    { id: "intersections", label: "Intersection Lab", icon: Layers },
    { id: "graph", label: "Knowledge Graph", icon: Network },
    { id: "discover", label: "Discover Opportunities", icon: Compass },
    { id: "scenarios", label: "Future Scenarios", icon: GitFork },
    { id: "saved", label: "My Opportunities", icon: Bookmark, badge: savedCount },
    { id: "tracker", label: "Action Tracker", icon: Kanban },
    { id: "profile", label: "Profile & Settings", icon: User },
  ];

  const syncLabel = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Never";

  const isDemoActive = dataMode === "demo" || activeOrigin === "demo";

  return (
    <div className="min-h-screen bg-[#07090e] text-slate-100 flex flex-col font-sans selection:bg-cyan-500 selection:text-black">
      {/* Top Telemetry Header */}
      <header className="sticky top-0 z-40 h-14 bg-[#090d14]/90 backdrop-blur-md border-b border-slate-800/80 px-2.5 sm:px-4 flex items-center justify-between gap-1.5 sm:gap-2 max-w-full overflow-x-clip">
        {/* Left branding */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden p-1.5 rounded-lg bg-slate-800 text-slate-300 shrink-0"
            aria-label="Toggle menu"
          >
            {mobileMenuOpen ? <X className="w-4 h-4 sm:w-5 sm:h-5" /> : <Menu className="w-4 h-4 sm:w-5 sm:h-5" />}
          </button>

          <div
            onClick={() => onSelectTab("overview")}
            className="cursor-pointer flex items-center gap-1.5 sm:gap-2 group min-w-0"
          >
            <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-gradient-to-br from-cyan-400 to-blue-600 flex items-center justify-center font-bold text-black text-xs sm:text-sm shadow-md shadow-cyan-500/20 group-hover:scale-105 transition-transform shrink-0">
              V
            </div>
            <span className="font-extrabold tracking-wider text-sm sm:text-lg text-white truncate">
              VANTAGE
            </span>
            <span className="hidden sm:inline-block text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700 shrink-0">
              2.0 OS
            </span>
          </div>
        </div>

        {/* Center: Global Search trigger */}
        <div className="flex-1 max-w-md mx-2 hidden sm:block">
          <button
            onClick={onOpenSearch}
            className="w-full flex items-center justify-between px-3.5 py-1.5 rounded-lg bg-[#0c1017] border border-slate-800 text-xs text-slate-400 hover:border-slate-700 hover:text-slate-300 transition"
          >
            <span className="flex items-center gap-2 truncate">
              <Search className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span className="truncate">Search live opportunities, grants, signals...</span>
            </span>
            <kbd className="font-mono text-[10px] bg-slate-800 px-1.5 py-0.5 rounded text-slate-400 shrink-0">
              Ctrl+K
            </kbd>
          </button>
        </div>

        {/* Right Telemetry Controls */}
        <div className="flex items-center gap-1.5 sm:gap-2 text-xs shrink-0">
          <button
            onClick={onOpenSearch}
            className="sm:hidden p-1.5 rounded-lg bg-slate-800 text-slate-300"
            aria-label="Open search"
          >
            <Search className="w-3.5 h-3.5" />
          </button>

          {/* Source Health & Last Sync */}
          <div className="hidden xl:flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#0c1017] border border-slate-800 text-[11px] font-mono">
            <span
              className={`w-2 h-2 rounded-full ${
                sourceHealthSummary.healthy > 0
                  ? "bg-emerald-400"
                  : sourceHealthSummary.failing > 0
                  ? "bg-rose-400"
                  : "bg-amber-400"
              }`}
            />
            <span className="text-slate-300">
              {sourceHealthSummary.healthy}/{sourceHealthSummary.total} sources
            </span>
            <span className="text-slate-600">•</span>
            <span className="text-slate-400">Sync: {syncLabel}</span>
          </div>

          {/* Sync Live Sources Button */}
          <button
            onClick={onTriggerSync}
            disabled={isSyncing}
            className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-300 font-semibold text-[11px] transition disabled:opacity-60"
            title="Fetch and persist live public intelligence sources"
            aria-label="Sync live sources"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? "animate-spin" : ""}`} />
            <span className="hidden md:inline">{isSyncing ? "Syncing..." : "Sync Live"}</span>
          </button>

          {/* Mode Switch: Demo vs Live */}
          <div className="flex items-center gap-0.5 sm:gap-1 bg-[#0c1017] border border-slate-800 rounded-lg p-0.5 text-[10px] sm:text-[11px]">
            <button
              onClick={() => onChangeDataMode("demo")}
              className={`px-1.5 sm:px-2 py-1 rounded transition ${
                isDemoActive
                  ? "bg-amber-500/20 text-amber-300 font-bold"
                  : "text-slate-500 hover:text-slate-300"
              }`}
            >
              DEMO
            </button>
            <button
              onClick={() => onChangeDataMode("live")}
              className={`px-1.5 sm:px-2 py-1 rounded transition ${
                !isDemoActive
                  ? "bg-emerald-500/20 text-emerald-300 font-bold"
                  : "text-slate-500 hover:text-slate-300"
              }`}
            >
              {activeOrigin === "cached" ? "CACHED" : "LIVE"}
            </button>
          </div>

          {/* Auth Status Pill (when workstation token is enforced) */}
          {authRequired && onOpenAuthModal && (
            <button
              onClick={onOpenAuthModal}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition ${
                isAuthenticated
                  ? "bg-emerald-950/30 border-emerald-700/40 text-emerald-300"
                  : "bg-amber-950/40 border-amber-500/50 text-amber-300 hover:bg-amber-900/40"
              }`}
              title={isAuthenticated ? "Workstation unlocked" : "Unlock workstation"}
            >
              {isAuthenticated ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
              <span className="hidden lg:inline">{isAuthenticated ? "Unlocked" : "Unlock"}</span>
            </button>
          )}

          {/* Proactive Briefing & Notification Centre Bell */}
          {onOpenNotifications && (
            <button
              type="button"
              onClick={onOpenNotifications}
              aria-label={`Open proactive intelligence notifications (${unreadNotificationsCount} unread)`}
              className="relative p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg bg-[#0c1017] border border-slate-800 text-slate-300 hover:border-cyan-500/40 hover:text-cyan-300 transition inline-flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-cyan-400"
            >
              <Bell className="w-3.5 h-3.5 text-cyan-400" />
              <span className="hidden lg:inline text-[11px] font-semibold">Alerts</span>
              {unreadNotificationsCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-cyan-500 text-black font-bold text-[10px] leading-tight">
                  {unreadNotificationsCount}
                </span>
              )}
            </button>
          )}

          {/* User Profile Pill */}
          <button
            onClick={() => onSelectTab("profile")}
            className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#0e141f] border border-slate-800 hover:border-cyan-500/40 transition"
          >
            <div className="w-5 h-5 rounded-full bg-cyan-500/20 text-cyan-400 flex items-center justify-center font-bold text-[10px]">
              {profile.name.charAt(0)}
            </div>
            <span className="hidden lg:inline text-xs font-semibold text-slate-200">
              {profile.name}
            </span>
          </button>
        </div>
      </header>

      {/* Main Body */}
      <div className="flex-1 flex overflow-hidden">
        {/* Desktop Collapsible Left Sidebar */}
        <aside
          className={`hidden md:flex flex-col border-r border-slate-800/80 bg-[#080c13] transition-all duration-300 ${
            sidebarCollapsed ? "w-16" : "w-64"
          }`}
        >
          <nav aria-label="Primary sections" className="p-3 space-y-1 flex-1 overflow-y-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = currentTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => onSelectTab(item.id)}
                  aria-current={isActive ? "page" : undefined}
                  title={sidebarCollapsed ? item.label : undefined}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                    isActive
                      ? "bg-cyan-500/10 text-cyan-300 font-semibold border border-cyan-500/30 shadow-sm shadow-cyan-950/20"
                      : "text-slate-300 hover:text-white hover:bg-slate-800/50"
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? "text-cyan-400" : "text-slate-400"}`} />
                  {!sidebarCollapsed && (
                    <span className="truncate text-left flex-1">{item.label}</span>
                  )}
                  {!sidebarCollapsed && item.badge !== undefined && Number(item.badge) > 0 && (
                    <span className="text-[10px] font-mono font-bold px-1.5 py-0.2 rounded-full bg-cyan-950 text-cyan-400 border border-cyan-800">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="p-3 border-t border-slate-800/80 flex items-center justify-between">
            {!sidebarCollapsed && (
              <div className="text-[10px] text-slate-400 font-mono">
                VANTAGE v2.0 • Phase 5
              </div>
            )}
            <button
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition mx-auto"
              aria-label="Toggle sidebar"
            >
              {sidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
          </div>
        </aside>

        {/* Mobile Navigation Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 md:hidden flex">
            <div
              className="fixed inset-0 bg-black/70 backdrop-blur-sm"
              onClick={() => setMobileMenuOpen(false)}
            />
            <div className="relative w-64 bg-[#090d14] border-r border-slate-800 p-4 flex flex-col space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                <span className="font-bold text-white tracking-wider">Navigation</span>
                <button
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1 rounded text-slate-400"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = currentTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        onSelectTab(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition ${
                        isActive
                          ? "bg-cyan-500/10 text-cyan-300 font-semibold border border-cyan-500/30"
                          : "text-slate-400 hover:text-white hover:bg-slate-800"
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                      {item.badge !== undefined && Number(item.badge) > 0 && (
                        <span className="ml-auto text-[10px] px-1.5 py-0.2 rounded-full bg-cyan-950 text-cyan-400">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Main Content Area */}
        <main id="main-content" tabIndex={-1} className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto w-full focus:outline-none">
          {children}
        </main>
      </div>
    </div>
  );
}
