"use client";

import { useState, useEffect, useCallback } from "react";
import type {
  IntelligenceSignal,
  IntersectionHypothesis,
  Opportunity,
  OpportunityStatus,
  SourceHealthRecord,
  StorageStats,
  UserOpportunityRecord,
  UserProfile,
} from "@/types";
import {
  RAW_FUTURE_SCENARIOS,
  RAW_HISTORICAL_EVENTS,
  RAW_INTERSECTIONS,
} from "@/lib/data/seed";
import { DEFAULT_USER_PROFILE } from "@/lib/data/profile";
import { AppShell, type NavTab } from "@/components/shared/AppShell";
import { OverviewView } from "@/components/dashboard/OverviewView";
import { IntelligenceFeedView } from "@/components/intelligence/IntelligenceFeedView";
import { HistoricalView } from "@/components/intelligence/HistoricalView";
import { IntersectionLabView } from "@/components/intersections/IntersectionLabView";
import { DiscoverOpportunitiesView } from "@/components/opportunities/DiscoverOpportunitiesView";
import { FutureScenariosView } from "@/components/scenarios/FutureScenariosView";
import { ActionTrackerView } from "@/components/tracker/ActionTrackerView";
import { ProfileSettingsView } from "@/components/profile/ProfileSettingsView";
import { OpportunityDetailModal } from "@/components/opportunities/OpportunityDetailModal";
import { ResearchModal } from "@/components/research/ResearchModal";
import { KnowledgeGraphView } from "@/components/graph/KnowledgeGraphView";
import { NotificationCentreModal } from "@/components/notifications/NotificationCentreModal";

const STORAGE_KEY_PROFILE = "vantage_user_profile_v1";

interface DashboardApiPayload {
  dataMode: "live" | "cached" | "demo";
  authenticated?: boolean;
  authRequired?: boolean;
  lastSyncedAt: string | null;
  storageStats: StorageStats;
  sourceHealthSummary: { total: number; healthy: number; degraded: number; failing: number };
  featuredIntersections: IntersectionHypothesis[];
}

export default function VantageApp() {
  const [currentTab, setCurrentTab] = useState<NavTab>("overview");
  const [dataMode, setDataMode] = useState<"auto" | "live" | "demo">("auto");
  const [activeOrigin, setActiveOrigin] = useState<"live" | "cached" | "demo">("demo");
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [storageStats, setStorageStats] = useState<StorageStats | null>(null);
  const [sourceHealth, setSourceHealth] = useState<SourceHealthRecord[]>([]);
  const [sourceHealthSummary, setSourceHealthSummary] = useState({
    total: 8,
    healthy: 0,
    degraded: 0,
    failing: 0,
  });

  const [userProfile, setUserProfile] = useState<UserProfile>(DEFAULT_USER_PROFILE);
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [signals, setSignals] = useState<IntelligenceSignal[]>([]);
  const [savedRecords, setSavedRecords] = useState<UserOpportunityRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [selectedOpportunity, setSelectedOpportunity] = useState<Opportunity | null>(null);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [authRequired, setAuthRequired] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(true);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authTokenInput, setAuthTokenInput] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);

  const fetchIntelligenceData = useCallback(
    async (profileToUse: UserProfile, requestedMode: "auto" | "live" | "demo") => {
      setIsLoading(true);
      setErrorMessage(null);
      try {
        const [dashRes, sigRes, oppRes, statusRes, savedRes] = await Promise.all([
          fetch(`/api/dashboard?mode=${requestedMode}`),
          fetch(`/api/signals?mode=${requestedMode}`),
          fetch("/api/opportunities/discover", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              mode: requestedMode,
              includeExpired: true,
              userProfile: profileToUse,
            }),
          }),
          fetch("/api/ingestion/status"),
          fetch("/api/my-opportunities"),
        ]);

        if (dashRes.ok) {
          const dash = (await dashRes.json()) as DashboardApiPayload;
          setActiveOrigin(dash.dataMode);
          setLastSyncedAt(dash.lastSyncedAt);
          setStorageStats(dash.storageStats);
          setSourceHealthSummary(dash.sourceHealthSummary);
          setAuthRequired(Boolean(dash.authRequired));
          setIsAuthenticated(dash.authenticated ?? true);
        }

        if (sigRes.ok) {
          const sigData = (await sigRes.json()) as { signals: IntelligenceSignal[] };
          setSignals(sigData.signals ?? []);
        }

        if (oppRes.ok) {
          const oppData = (await oppRes.json()) as { opportunities: Opportunity[] };
          setOpportunities(oppData.opportunities ?? []);
        }

        if (statusRes.ok) {
          const stData = (await statusRes.json()) as { sources: SourceHealthRecord[] };
          setSourceHealth(stData.sources ?? []);
        }

        if (savedRes.ok) {
          const savedData = (await savedRes.json()) as { myOpportunities: UserOpportunityRecord[] };
          setSavedRecords(savedData.myOpportunities ?? []);
        }
        const schedRes = await fetch("/api/scheduler");
        if (schedRes.ok) {
          const schedData = (await schedRes.json()) as {
            briefing?: { notifications?: Array<{ read?: boolean; dismissed?: boolean }> };
          };
          const unread = (schedData.briefing?.notifications ?? []).filter(
            (n) => !n.read && !n.dismissed
          ).length;
          setUnreadNotificationsCount(unread);
        }
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to load live intelligence from server."
        );
      } finally {
        setIsLoading(false);
      }
    },
    []
  );

  // Initial load from localStorage + server APIs
  useEffect(() => {
    let initialProfile = DEFAULT_USER_PROFILE;
    try {
      const savedProf = localStorage.getItem(STORAGE_KEY_PROFILE);
      if (savedProf) {
        initialProfile = JSON.parse(savedProf) as UserProfile;
      }
    } catch {
      // ignore localStorage parse error
    }

    let cancelled = false;
    (async () => {
      if (!cancelled) {
        setUserProfile(initialProfile);
        await fetchIntelligenceData(initialProfile, "auto");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [fetchIntelligenceData]);

  // Keyboard shortcut Ctrl+K / Cmd+K to open search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        e.preventDefault();
        setIsSearchOpen(true);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleChangeDataMode = async (mode: "live" | "demo") => {
    setDataMode(mode);
    await fetchIntelligenceData(userProfile, mode);
  };

  const handleTriggerSync = async (sourceIds?: string[]) => {
    setIsSyncing(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/ingestion/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sourceIds ? { sourceIds } : {}),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMessage(payload.error ?? "Ingestion sync failed.");
        return;
      }
      setDataMode("live");
      await fetchIntelligenceData(userProfile, "live");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Network error during source synchronization."
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSaveProfile = async (updated: UserProfile) => {
    setUserProfile(updated);
    try {
      localStorage.setItem(STORAGE_KEY_PROFILE, JSON.stringify(updated));
    } catch {
      // ignore storage quota errors
    }
    await fetch("/api/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile: updated }),
    }).catch(() => { });
    await fetchIntelligenceData(updated, dataMode);
  };

  const handleSaveOpportunity = async (
    oppId: string,
    status: OpportunityStatus = "discovered",
    notes: string = ""
  ) => {
    try {
      const res = await fetch("/api/my-opportunities", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ opportunityId: oppId, status, notes }),
      });
      if (res.ok) {
        const savedRes = await fetch("/api/my-opportunities");
        if (savedRes.ok) {
          const data = (await savedRes.json()) as { myOpportunities: UserOpportunityRecord[] };
          setSavedRecords(data.myOpportunities ?? []);
        }
      }
    } catch {
      // ignore non-blocking sync error
    }
  };

  const handleUpdateRecord = async (
    recordId: string,
    updates: Partial<UserOpportunityRecord> & {
      newExperiment?: { date?: string; hypothesis: string; result: string; learning: string };
    }
  ) => {
    setSavedRecords((prev) =>
      prev.map((r) => {
        if (r.id === recordId) {
          return {
            ...r,
            ...updates,
            experiments: updates.newExperiment
              ? [
                ...r.experiments,
                {
                  id: `exp-${Date.now()}`,
                  date: updates.newExperiment.date ?? new Date().toISOString().split("T")[0],
                  hypothesis: updates.newExperiment.hypothesis,
                  result: updates.newExperiment.result,
                  learning: updates.newExperiment.learning,
                },
              ]
              : r.experiments,
            updatedAt: new Date().toISOString(),
          };
        }
        return r;
      })
    );

    await fetch(`/api/my-opportunities/${recordId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates),
    }).catch(() => { });
  };

  const savedOpportunityIds = savedRecords.map((r) => r.opportunityId);
  const savedOpportunities = opportunities.filter((o) => savedOpportunityIds.includes(o.id));

  const handleUnlockWorkstation = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const res = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: authTokenInput }),
      });
      const data = (await res.json()) as { authenticated?: boolean; error?: string };
      if (!res.ok) {
        setAuthError(data.error ?? "Authentication failed.");
        return;
      }
      setIsAuthenticated(Boolean(data.authenticated));
      setIsAuthModalOpen(false);
      setAuthTokenInput("");
      await fetchIntelligenceData(userProfile, dataMode);
    } catch {
      setAuthError("Network error while unlocking workstation.");
    }
  };

  return (
    <AppShell
      currentTab={currentTab}
      onSelectTab={setCurrentTab}
      profile={userProfile}
      savedCount={savedRecords.length}
      onOpenSearch={() => setIsSearchOpen(true)}
      dataMode={dataMode}
      activeOrigin={activeOrigin}
      onChangeDataMode={handleChangeDataMode}
      lastSyncedAt={lastSyncedAt}
      sourceHealthSummary={sourceHealthSummary}
      isSyncing={isSyncing}
      onTriggerSync={() => handleTriggerSync()}
      authRequired={authRequired}
      isAuthenticated={isAuthenticated}
      onOpenAuthModal={() => setIsAuthModalOpen(true)}
      unreadNotificationsCount={unreadNotificationsCount}
      onOpenNotifications={() => setIsNotificationsOpen(true)}
    >
      {currentTab === "overview" && (
        <OverviewView
          signals={signals}
          opportunities={opportunities}
          intersections={RAW_INTERSECTIONS}
          profile={userProfile}
          dataOrigin={activeOrigin}
          lastSyncedAt={lastSyncedAt}
          storageStats={storageStats}
          sourceHealth={sourceHealth}
          isLoading={isLoading}
          isSyncing={isSyncing}
          errorMessage={errorMessage}
          onTriggerSync={() => handleTriggerSync()}
          onSelectOpportunity={setSelectedOpportunity}
          onNavigateTab={(tab) => setCurrentTab(tab as NavTab)}
          onSaveOpportunity={(id) => handleSaveOpportunity(id)}
          savedOpportunityIds={savedOpportunityIds}
        />
      )}

      {currentTab === "feed" && (
        <IntelligenceFeedView
          signals={signals}
          sourceHealth={sourceHealth}
          isLoading={isLoading}
          isSyncing={isSyncing}
          errorMessage={errorMessage}
          onTriggerSync={handleTriggerSync}
          onOpenResearchModal={() => setIsSearchOpen(true)}
        />
      )}

      {currentTab === "historical" && <HistoricalView events={RAW_HISTORICAL_EVENTS} />}

      {currentTab === "intersections" && <IntersectionLabView profile={userProfile} />}

      {currentTab === "graph" && (
        <KnowledgeGraphView
          onSelectQuery={() => {
            setIsSearchOpen(true);
          }}
        />
      )}

      {currentTab === "discover" && (
        <DiscoverOpportunitiesView
          opportunities={opportunities}
          profile={userProfile}
          isLoading={isLoading}
          errorMessage={errorMessage}
          onTriggerSync={() => handleTriggerSync()}
          onSelectOpportunity={setSelectedOpportunity}
          onSaveOpportunity={(id) => handleSaveOpportunity(id)}
          savedOpportunityIds={savedOpportunityIds}
        />
      )}

      {currentTab === "scenarios" && <FutureScenariosView scenarios={RAW_FUTURE_SCENARIOS} />}

      {currentTab === "saved" && (
        <div className="space-y-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-800">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                My Saved Opportunities ({savedOpportunities.length})
              </h1>
              <p className="text-xs sm:text-sm text-slate-400">
                Bookmarked opportunities under active investigation or execution.
              </p>
            </div>
            <button
              onClick={() => setCurrentTab("tracker")}
              className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-bold transition"
            >
              Open Action Tracker Kanban →
            </button>
          </div>

          <DiscoverOpportunitiesView
            opportunities={savedOpportunities}
            profile={userProfile}
            isLoading={isLoading}
            onSelectOpportunity={setSelectedOpportunity}
            onSaveOpportunity={(id) => handleSaveOpportunity(id)}
            savedOpportunityIds={savedOpportunityIds}
          />
        </div>
      )}

      {currentTab === "tracker" && (
        <ActionTrackerView
          records={savedRecords}
          allOpportunities={opportunities}
          onUpdateRecord={handleUpdateRecord}
          onSelectOpportunity={setSelectedOpportunity}
        />
      )}

      {currentTab === "profile" && (
        <ProfileSettingsView profile={userProfile} onSaveProfile={handleSaveProfile} />
      )}

      {selectedOpportunity && (
        <OpportunityDetailModal
          opportunity={selectedOpportunity}
          onClose={() => setSelectedOpportunity(null)}
          onSaveToTracker={(id, status, notes) => handleSaveOpportunity(id, status, notes)}
          isSaved={savedOpportunityIds.includes(selectedOpportunity.id)}
        />
      )}

      <ResearchModal isOpen={isSearchOpen} onClose={() => setIsSearchOpen(false)} />
      <NotificationCentreModal
        isOpen={isNotificationsOpen}
        onClose={() => setIsNotificationsOpen(false)}
        onBriefingUpdated={setUnreadNotificationsCount}
      />

      {isAuthModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <form
            onSubmit={handleUnlockWorkstation}
            className="w-full max-w-md bg-[#0c1017] border border-slate-800 rounded-xl p-6 space-y-4 shadow-2xl"
          >
            <h2 className="text-base font-bold text-white">Unlock VANTAGE Workstation</h2>
            <p className="text-xs text-slate-400">
              Enter your server access token (VANTAGE_ADMIN_TOKEN) to access private profile, saved tracker, and live ingestion triggers via an HttpOnly session cookie.
            </p>
            {authError && (
              <div className="p-2.5 rounded bg-rose-950/40 border border-rose-500/40 text-xs text-rose-200">
                {authError}
              </div>
            )}
            <input
              type="password"
              value={authTokenInput}
              onChange={(e) => setAuthTokenInput(e.target.value)}
              placeholder="Workstation access token..."
              className="w-full bg-[#080c13] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsAuthModalOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 text-xs text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-xs font-bold text-black"
              >
                Unlock
              </button>
            </div>
          </form>
        </div>
      )}
    </AppShell>
  );
}
