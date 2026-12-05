import { useMutation, useQueryClient } from "@tanstack/react-query";

import { characterRepository } from "@/entities/character/api/characterRepository";

/** The skill lives in several caches (home, plan, calendar, report): refresh everything of the character */
export function useSkillEdit(characterId: string | undefined) {
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["character", characterId] });
    void queryClient.invalidateQueries({ queryKey: ["calendar"] });
  };
  const rename = useMutation({
    mutationFn: (v: { skillId: string; name: string }) =>
      characterRepository.renameSkill(v.skillId, v.name),
    onSuccess: refresh,
  });
  const setIcon = useMutation({
    mutationFn: (v: { skillId: string; icon: string }) =>
      characterRepository.setSkillIcon(v.skillId, v.icon),
    onSuccess: refresh,
  });
  return { rename, setIcon };
}
