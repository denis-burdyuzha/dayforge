import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { addDays, DEFAULT_DAY_START_TIME, getUserDayDate } from "@/shared/lib/userDay";
import { useServerOffset } from "@/shared/lib/useServerClock";

import { profileRepository } from "../api/profileRepository";
import type { Profile } from "./profileTypes";

export const profileQueryKey = (userId: string) => ["profile", userId] as const;

export function useProfile(userId: string | undefined) {
  return useQuery<Profile | null>({
    queryKey: userId ? profileQueryKey(userId) : ["profile", "__none__"],
    queryFn: () => profileRepository.getProfile(userId!),
    enabled: Boolean(userId),
    staleTime: 5 * 60_000,
  });
}

/**
 * The game clock (serverNow: real time or the simulator's virtual time) that re-renders the caller every minute, when
 * the tab regains focus and when the clock is re-synced.
 */
function useNow(): Date {
  const offset = useServerOffset();
  const [deviceNow, setDeviceNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setDeviceNow(Date.now());
    const id = window.setInterval(tick, 60_000);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", tick);
    };
  }, []);
  return useMemo(() => new Date(deviceNow + offset), [deviceNow, offset]);
}

export interface UserToday {
  /** the user's day date ("YYYY-MM-DD") by the day boundary */
  today: string;
  tomorrow: string;
  dayStartTime: string;
  now: Date;
  /** false until the profile (and so the boundary) is known */
  ready: boolean;
}

/** «Today» of the user: getUserDayDate with the profile's day boundary */
export function useUserToday(userId: string | undefined): UserToday {
  const { data: profile, isSuccess, isError } = useProfile(userId);
  const now = useNow();
  const dayStartTime = profile?.dayStartTime ?? DEFAULT_DAY_START_TIME;
  const today = getUserDayDate(now, dayStartTime);
  return { today, tomorrow: addDays(today, 1), dayStartTime, now, ready: isSuccess || isError };
}
