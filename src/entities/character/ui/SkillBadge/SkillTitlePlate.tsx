import { skillFormStatus } from "../../model/skillForm";
import type { SkillView } from "../../model/skillPresentation";
import styles from "./SkillBadge.module.scss";
import { SkillIcon } from "./SkillIcon";

export interface SkillTitlePlateProps {
  /** the title skill (pickTitleSkill); null → nothing is rendered */
  skill: SkillView | null;
  className?: string | undefined;
  /** long titles wrap instead of an ellipsis (the share image) */
  wrap?: boolean;
  /** false — the tooltip shows no level / form (someone else's character: not shared) */
  details?: boolean;
}

/** Title plate under the avatar: skill icon (20px) in its form ring + «{ранг} · {навык}» */
export function SkillTitlePlate({
  skill,
  className,
  wrap = false,
  details = true,
}: SkillTitlePlateProps) {
  if (!skill) return null;
  const text = `${skill.rank} · ${skill.name}`;
  return (
    <div
      className={[styles.plate, className ?? ""].filter(Boolean).join(" ")}
      data-testid="skill-title-plate"
      title={
        details
          ? `${text} · ур. ${skill.level} · ${skillFormStatus(skill.form).label.toLowerCase()}`
          : text
      }
    >
      <SkillIcon
        name={skill.name}
        primaryAttribute={skill.primaryAttribute}
        iconKey={skill.iconKey}
        form={skill.form}
        size={28}
        iconSize={20}
      />
      <span className={[styles.plateText, wrap ? styles.plateTextWrap : ""].join(" ")}>{text}</span>
    </div>
  );
}
