import {
  type Alliance,
  type Challenge,
  useMyAlliances,
  useMyChallenges,
} from "@/entities/challenge";

export type ChallengeResultItem =
  { kind: "challenge"; challenge: Challenge } | { kind: "alliance"; alliance: Alliance };

/** The first result not seen yet: challenges first, then alliances */
export function useUnseenChallengeResult(): {
  isLoading: boolean;
  item: ChallengeResultItem | null;
} {
  const challenges = useMyChallenges();
  const alliances = useMyAlliances();
  const c = challenges.data?.find((x) => x.status === "finished" && !x.resultSeen);
  const a = alliances.data?.find(
    (x) =>
      (x.status === "succeeded" || x.status === "failed") &&
      x.myStatus === "joined" &&
      !x.resultSeen,
  );
  return {
    isLoading: challenges.isLoading || alliances.isLoading,
    item: c ? { kind: "challenge", challenge: c } : a ? { kind: "alliance", alliance: a } : null,
  };
}
