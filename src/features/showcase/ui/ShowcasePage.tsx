import { useReducedMotion } from "framer-motion";
import { X } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { useAppState } from "@/entities/auth/model/useAppState";
import { ATTRIBUTE_COLORS, getAspect } from "@/entities/character/model/aspect";
import { computeAvatarParams } from "@/entities/character/model/avatarEngine";
import { characterClasses } from "@/entities/character/model/classes";
import { topRelics } from "@/entities/character/model/relics";
import { pickTitleSkill, toSkillView } from "@/entities/character/model/skillPresentation";
import { useCharacterData } from "@/entities/character/model/useCharacterData";
import { useMyRelics } from "@/entities/character/model/useRelics";
import { useStreak } from "@/entities/character/model/useStreak";
import { Button } from "@/shared/ui/Button/ui/Button";
import { LoadingScreen } from "@/shared/ui/LoadingScreen/LoadingScreen";

import { showcaseBackground } from "../model/showcaseBackground";
import { showcaseStats } from "../model/showcaseStats";
import { useShowcaseTimeline } from "../model/useShowcaseTimeline";
import styles from "./Showcase.module.scss";
import { ShowcaseScene } from "./ShowcaseScene";

/** /app/showcase — the character in full screen: a ~3 s reveal, a tap on the character replays it */
export function ShowcasePage() {
  const navigate = useNavigate();
  const { session } = useAppState();
  const userId = session?.user?.id;
  const { character, attributes, characterSkills, isLoading } = useCharacterData(userId);
  const { data: streak } = useStreak(userId);
  const { data: relicProgress } = useMyRelics(userId);
  const reduce = useReducedMotion() ?? false;
  const [runKey, setRunKey] = useState(0);
  const frame = useShowcaseTimeline(runKey, reduce);

  if (isLoading || !character) return <LoadingScreen />;

  const avatarParams = computeAvatarParams(character, attributes, characterSkills);
  const aspect = getAspect(avatarParams.attributeValues);
  const charClass = characterClasses.find((c) => c.id === character.class);
  const titleSkill = pickTitleSkill(characterSkills.map((s) => toSkillView(s, attributes)));
  const stats = showcaseStats({
    createdAt: character.createdAt,
    skillHours: characterSkills.map((s) => s.totalHours),
    streak: streak?.current ?? 0,
  });

  const close = () => {
    // opened from the app → back; opened directly → home
    if (window.history.length > 1) navigate(-1);
    else navigate("/app", { replace: true });
  };

  return (
    <div
      className={styles.page}
      style={showcaseBackground(aspect ? ATTRIBUTE_COLORS[aspect] : null)}
      data-testid="showcase"
    >
      <button
        type="button"
        className={styles.close}
        onClick={close}
        aria-label="Закрыть"
        data-testid="showcase-close"
      >
        <X size={24} aria-hidden="true" />
      </button>

      <ShowcaseScene
        name={character.name}
        className={charClass ? `${charClass.avatarIcon} ${charClass.name}` : null}
        avatarParams={avatarParams}
        titleSkill={titleSkill}
        relics={relicProgress ? topRelics(relicProgress) : []}
        stats={stats}
        frame={frame}
        ringSize={Math.min(340, Math.round(window.innerWidth * 0.86))}
        relicSize={40}
        onAvatarClick={() => setRunKey((k) => k + 1)}
      />

      <footer className={styles.footer}>
        <p className={styles.brand}>Dayforge</p>
        <Button variant="secondary" disabled data-testid="showcase-save">
          Сохранить картинку
        </Button>
      </footer>
    </div>
  );
}
