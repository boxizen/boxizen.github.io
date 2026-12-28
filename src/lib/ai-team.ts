import {
  DEFAULT_STALE_MINUTES,
  VALID_RECENT_ITEM_STATUSES,
  VALID_ROLE_IDS,
  applyLivePayload,
  formatRelativeTimeZh,
  isAllowedLiveResponseUrl,
  isAllowedLiveStatusUrl,
  pickMiniTrioAvatars,
  sanitizePublicText,
  sanitizeRecentItems,
} from "./ai-team-logic.mjs";

export type AiTeamAvatar = "kino" | "milo" | "vega" | "koda" | "sora" | "vera";
export type AiTeamRoleId = "cto" | "ux" | "arch" | "dev" | "doc" | "qa";
export type AiTeamStatus = "working" | "waiting" | "idle";
export type AiTeamRecentItemStatus = "working" | "waiting" | "done";

export interface AiTeamMember {
  id: string;
  nickname: string;
  role: string;
  avatar: AiTeamAvatar;
  status: AiTeamStatus;
  activity?: string;
}

export interface AiTeamRecentItem {
  date: string;
  title: string;
  status: AiTeamRecentItemStatus;
  statusLabel?: string;
  roles?: AiTeamRoleId[];
}

export interface AiTeamConfig {
  enabled: boolean;
  defaultExpanded: boolean;
  staleAfterMinutes: number;
  liveStatusUrl: string;
  recentUpdate: string;
  recentItems?: AiTeamRecentItem[];
  updatedAt: string;
  lead: AiTeamMember;
  members: AiTeamMember[];
}

export interface AiTeamViewState {
  barMode: AiTeamStatus;
  barCountText: string;
  barSubText: string;
  syncMetaText: string;
  isAllIdle: boolean;
  trioAvatars: AiTeamAvatar[];
}

export {
  DEFAULT_STALE_MINUTES,
  VALID_RECENT_ITEM_STATUSES,
  VALID_ROLE_IDS,
  applyLivePayload,
  formatRelativeTimeZh,
  isAllowedLiveResponseUrl,
  isAllowedLiveStatusUrl,
  pickMiniTrioAvatars,
  sanitizePublicText,
  sanitizeRecentItems,
};

export function buildStaticViewState(config: AiTeamConfig): AiTeamViewState {
  const all = [config.lead, ...config.members];
  const workingCount = all.filter((r) => r.status === "working").length;
  const waitingCount = all.filter((r) => r.status === "waiting").length;
  const isAllIdle = workingCount === 0 && waitingCount === 0;
  const barMode: AiTeamStatus = isAllIdle
    ? "idle"
    : workingCount > 0
      ? "working"
      : "waiting";

  const barCountText =
    barMode === "working"
      ? `${workingCount} 位协作中`
      : barMode === "waiting"
        ? `${waitingCount} 位待确认`
        : "待命中";

  const firstWorkingMember = config.members.find((m) => m.status === "working");
  const firstWaitingMember = config.members.find((m) => m.status === "waiting");
  const headline =
    firstWorkingMember?.activity ||
    firstWaitingMember?.activity ||
    config.lead.activity ||
    "待机快照";

  const barSubText = isAllIdle ? "待机快照" : headline;
  const syncMetaText = isAllIdle ? "待机快照" : "配置快照";

  return {
    barMode,
    barCountText,
    barSubText,
    syncMetaText,
    isAllIdle,
    trioAvatars: pickMiniTrioAvatars(
      config.lead,
      config.members,
    ) as AiTeamAvatar[],
  };
}
