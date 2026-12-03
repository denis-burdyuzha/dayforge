import { supabase } from "@/shared/api/supabase/client";

import {
  type Alliance,
  type AllianceMetric,
  type Challenge,
  type ChallengeInvite,
  type ChallengeMetric,
  mapAlliance,
  mapAlliances,
  mapChallenge,
  mapChallengeInvite,
  mapChallenges,
  mapSeals,
  type Seals,
} from "../model/challengeTypes";

/** The server's error code (RAISE … MESSAGE = 'CODE') */
export class ChallengeError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

function fail(error: { message: string }): never {
  throw new ChallengeError(error.message);
}

export interface NewChallenge {
  opponentId: string | null;
  metric: ChallengeMetric;
  skill: string | null;
  durationDays: 3 | 7;
}

export interface NewAlliance {
  title: string;
  metric: AllianceMetric;
  skill: string | null;
  attributeCode: string | null;
  targetHours: number;
  friendIds: string[];
}

/** Challenges and alliances: everything through RPCs — the other players only in the fields the server picks */
export const challengeRepository = {
  async getMyChallenges(): Promise<Challenge[]> {
    const { data, error } = await supabase.rpc("get_my_challenges");
    if (error) fail(error);
    return mapChallenges(data);
  },

  async createChallenge(input: NewChallenge): Promise<{ id: string; inviteToken: string }> {
    const { data, error } = await supabase.rpc("create_challenge", {
      // a link challenge has no opponent (SQL NULL)
      p_opponent_id: input.opponentId as string,
      p_metric: input.metric,
      p_skill_name: (input.metric === "skill_hours" ? input.skill : null) as string,
      p_duration_days: input.durationDays,
    });
    if (error) fail(error);
    const r = (data ?? {}) as { id?: string; invite_token?: string };
    return { id: r.id ?? "", inviteToken: r.invite_token ?? "" };
  },

  async acceptById(id: string): Promise<Challenge> {
    const { data, error } = await supabase.rpc("accept_challenge", {
      p_challenge_id: id,
      p_token: null as unknown as string,
    });
    if (error) fail(error);
    return mapChallenge(data);
  },

  async acceptByToken(token: string): Promise<Challenge> {
    const { data, error } = await supabase.rpc("accept_challenge", {
      p_challenge_id: null as unknown as string,
      p_token: token,
    });
    if (error) fail(error);
    return mapChallenge(data);
  },

  async decline(id: string): Promise<void> {
    const { error } = await supabase.rpc("decline_challenge", { p_challenge_id: id });
    if (error) fail(error);
  },

  async cancel(id: string): Promise<void> {
    const { error } = await supabase.rpc("cancel_challenge", { p_challenge_id: id });
    if (error) fail(error);
  },

  async markSeen(id: string): Promise<void> {
    const { error } = await supabase.rpc("mark_challenge_result_seen", { p_challenge_id: id });
    if (error) fail(error);
  },

  async rematch(id: string): Promise<{ id: string; inviteToken: string }> {
    const { data, error } = await supabase.rpc("create_rematch", { p_challenge_id: id });
    if (error) fail(error);
    const r = (data ?? {}) as { id?: string; invite_token?: string };
    return { id: r.id ?? "", inviteToken: r.invite_token ?? "" };
  },

  async getInvite(token: string): Promise<ChallengeInvite | null> {
    const { data, error } = await supabase.rpc("get_challenge_invite", { p_token: token });
    if (error) fail(error);
    return mapChallengeInvite(data);
  },

  async getMySeals(): Promise<Seals> {
    const { data, error } = await supabase.rpc("get_my_seals");
    if (error) fail(error);
    return mapSeals(data);
  },

  async getMyAlliances(): Promise<Alliance[]> {
    const { data, error } = await supabase.rpc("get_my_alliances");
    if (error) fail(error);
    return mapAlliances(data);
  },

  async createAlliance(input: NewAlliance): Promise<{ id: string }> {
    const { data, error } = await supabase.rpc("create_alliance", {
      p_title: input.title,
      p_metric: input.metric,
      p_skill_name: (input.metric === "skill_hours" ? input.skill : null) as string,
      p_attribute_code: (input.metric === "attribute_hours" ? input.attributeCode : null) as string,
      p_target_hours: input.targetHours,
      p_friend_ids: input.friendIds,
    });
    if (error) fail(error);
    return { id: String((data as { id?: string } | null)?.id ?? "") };
  },

  async joinAlliance(id: string): Promise<Alliance> {
    const { data, error } = await supabase.rpc("join_alliance", { p_alliance_id: id });
    if (error) fail(error);
    return mapAlliance(data);
  },

  async declineAlliance(id: string): Promise<void> {
    const { error } = await supabase.rpc("decline_alliance", { p_alliance_id: id });
    if (error) fail(error);
  },

  async leaveAlliance(id: string): Promise<void> {
    const { error } = await supabase.rpc("leave_alliance", { p_alliance_id: id });
    if (error) fail(error);
  },

  async markAllianceSeen(id: string): Promise<void> {
    const { error } = await supabase.rpc("mark_alliance_result_seen", { p_alliance_id: id });
    if (error) fail(error);
  },
};
