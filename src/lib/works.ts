import {
  ALLOWED_WORK_CATEGORIES,
  MAX_WORK_META_LEN,
  MAX_WORK_SUMMARY_LEN,
  VIDEO_WORK_GROUPS,
  WORK_ID_RE,
  buildVideoGroups as buildVideoGroupsRaw,
  formatFilmMeta,
  formatWorkSubtitle,
  isSafeWorkId,
  isSafeWorkText,
  normalizeWorkCategory,
  parseWorksDeepLink,
  resolveDisplayLines,
  resolveLightboxOpen,
  resolveWorkId,
  stepLightboxInGroup,
  validateWorkItem,
} from "./works-logic.mjs";

export type VideoWorkGroup = "film" | "guitar";

export interface WorkCategory {
  key: string;
  label: string;
  code: string;
}

export interface WorkItem {
  id?: string;
  title: string;
  displayLines?: string[];
  category: string;
  year?: string;
  meta?: string;
  subtitle?: string;
  sessionLabel?: string;
  tag?: string;
  duration?: string;
  poster?: string;
  video?: string;
  audio?: string;
  url?: string;
  summary?: string;
}

export interface ResolvedVideoWork extends WorkItem {
  id: string;
  group: VideoWorkGroup;
  category: VideoWorkGroup;
  indexInGroup: number;
  num: string;
  video: string;
  resolvedLines: string[];
  resolvedSubtitle: string;
  resolvedMeta: string;
  resolvedSession: string;
  resolvedTag: string;
}

export interface GroupedVideoWorks {
  film: ResolvedVideoWork[];
  guitar: ResolvedVideoWork[];
}

export function buildVideoGroups(items: WorkItem[] = []): GroupedVideoWorks {
  return buildVideoGroupsRaw(items) as GroupedVideoWorks;
}

export {
  ALLOWED_WORK_CATEGORIES,
  MAX_WORK_META_LEN,
  MAX_WORK_SUMMARY_LEN,
  VIDEO_WORK_GROUPS,
  WORK_ID_RE,
  formatFilmMeta,
  formatWorkSubtitle,
  isSafeWorkId,
  isSafeWorkText,
  normalizeWorkCategory,
  parseWorksDeepLink,
  resolveDisplayLines,
  resolveLightboxOpen,
  resolveWorkId,
  stepLightboxInGroup,
  validateWorkItem,
};
