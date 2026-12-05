import { X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { useProfile } from "@/entities/profile/model/useProfile";
import { publicCharacterUrl } from "@/entities/public-character/model/handle";
import { aspectBackground } from "@/shared/lib/aspectBackground";
import { COPY_FAILED_MESSAGE } from "@/shared/lib/copyText";
import { useNotifications } from "@/shared/lib/notifications/context";
import { renderNodeImage, shareFileName, shareOrDownload } from "@/shared/lib/shareImage";
import { shareText } from "@/shared/lib/shareText";
import { Button } from "@/shared/ui/Button/ui/Button";
import { LoadingScreen } from "@/shared/ui/LoadingScreen/LoadingScreen";

import { showcaseStats } from "../model/showcaseStats";
import { ShareCard } from "./ShareCard";
import styles from "./Showcase.module.scss";
import { ShowcaseStage } from "./ShowcaseStage";

/** /app/showcase — the character in full screen: a ~3 s reveal, a tap on the character replays it */
export function ShowcasePage() {
  const navigate = useNavigate();
  const { session } = useAppState();
  const userId = session?.user?.id;
  const { character, attributes, characterSkills, isLoading } = useCharacterData(userId);
  const { data: streak } = useStreak(userId);
  const { data: relicProgress } = useMyRelics(userId);
  const { data: profile } = useProfile(userId);
  const { notify } = useNotifications();
  // the share card is mounted only while the image is prepared
  const [preparing, setPreparing] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const characterName = character?.name ?? "";
  // stable avatar params: the reveal re-renders the scene ~12 times, the avatar (~1700 polygons) must not redraw
  const avatarParams = useMemo(
    () => (character ? computeAvatarParams(character, attributes, characterSkills) : null),
    [character, attributes, characterSkills],
  );
  const aspect = avatarParams ? getAspect(avatarParams.attributeValues) : null;

  useEffect(() => {
    if (!preparing) return;
    let cancelled = false;
    const node = cardRef.current;
    (async () => {
      try {
        if (!node) throw new Error("NO_NODE");
        const blob = await renderNodeImage(node, { width: 1080, height: 1920 });
        if (cancelled) return;
        const result = await shareOrDownload(
          blob,
          shareFileName(characterName),
          "Мой персонаж в Dayforge",
        );
        if (result === "downloaded") notify("Картинка сохранена", "success");
      } catch {
        if (!cancelled) notify("Не удалось подготовить картинку", "error");
      } finally {
        if (!cancelled) setPreparing(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [preparing, characterName, notify]);

  if (isLoading || !character || !avatarParams) return <LoadingScreen />;

  const charClass = characterClasses.find((c) => c.id === character.class);
  const aspectColor = aspect ? ATTRIBUTE_COLORS[aspect] : null;
  const relics = relicProgress ? topRelics(relicProgress) : [];
  const classLabel = charClass ? `${charClass.avatarIcon} ${charClass.name}` : null;
  const titleSkill = pickTitleSkill(characterSkills.map((s) => toSkillView(s, attributes)));
  const stats = showcaseStats({
    createdAt: character.createdAt,
    skillHours: characterSkills.map((s) => s.totalHours),
    streak: streak?.current ?? 0,
  });

  // the public page is on → «Ссылка на персонажа» next to «Сохранить картинку»
  const publicUrl =
    profile?.publicProfile && profile.handle ? publicCharacterUrl(profile.handle) : null;
  async function shareLink() {
    if (!publicUrl) return;
    const outcome = await shareText(publicUrl);
    if (outcome === "copied") notify("Ссылка скопирована", "success");
    if (outcome === "failed") notify(COPY_FAILED_MESSAGE, "error");
  }

  const close = () => {
    // opened from the app → back; opened directly → home
    if (window.history.length > 1) navigate(-1);
    else navigate("/app", { replace: true });
  };

  return (
    <div className={styles.page} style={aspectBackground(aspectColor)} data-testid="showcase">
      <button
        type="button"
        className={styles.close}
        onClick={close}
        aria-label="Закрыть"
        data-testid="showcase-close"
      >
        <X size={24} aria-hidden="true" />
      </button>

      <ShowcaseStage
        name={character.name}
        classLabel={classLabel}
        avatarParams={avatarParams}
        titleSkill={titleSkill}
        relics={relics}
        stats={stats}
        aspectColor={aspectColor}
      />

      <footer className={styles.footer}>
        <p className={styles.brand}>Dayforge</p>
        <div className={styles.footerActions}>
          <Button
            variant="secondary"
            onClick={() => setPreparing(true)}
            disabled={preparing}
            data-testid="showcase-save"
          >
            {preparing ? "Готовлю картинку…" : "Сохранить картинку"}
          </Button>
          <Button
            variant="secondary"
            onClick={() => navigate("/app/path")}
            data-testid="showcase-path"
          >
            Мой путь
          </Button>
          {publicUrl && (
            <Button
              variant="secondary"
              onClick={() => void shareLink()}
              data-testid="showcase-link"
            >
              Ссылка на персонажа
            </Button>
          )}
        </div>
      </footer>

      {preparing && (
        <ShareCard
          ref={cardRef}
          name={character.name}
          className={classLabel}
          avatarParams={avatarParams}
          titleSkill={titleSkill}
          relics={relics}
          stats={stats}
          aspectColor={aspectColor}
        />
      )}
    </div>
  );
}
