import { useReducedMotion } from "framer-motion";
import { X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import { useAppState } from "@/entities/auth/model/useAppState";
import { ATTRIBUTE_COLORS, getAspect, isAttributeKey } from "@/entities/character/model/aspect";
import { computeAvatarParams } from "@/entities/character/model/avatarEngine";
import { characterClasses } from "@/entities/character/model/classes";
import { topRelics } from "@/entities/character/model/relics";
import { pickTitleSkill, toSkillView } from "@/entities/character/model/skillPresentation";
import { useCharacterData } from "@/entities/character/model/useCharacterData";
import { useMyRelics } from "@/entities/character/model/useRelics";
import { useStreak } from "@/entities/character/model/useStreak";
import { aspectBackground } from "@/shared/lib/aspectBackground";
import { useNotifications } from "@/shared/lib/notifications/context";
import { renderNodeImage, shareFileName, shareOrDownload } from "@/shared/lib/shareImage";
import { Button } from "@/shared/ui/Button/ui/Button";
import { type ImpactHandle, ImpactLayer, impactVibrate, shakeElement } from "@/shared/ui/impact";
import { LoadingScreen } from "@/shared/ui/LoadingScreen/LoadingScreen";

import { showcaseStats } from "../model/showcaseStats";
import { useAvatarAssetStatus } from "../model/useAvatarAssetStatus";
import { useShowcaseTimeline } from "../model/useShowcaseTimeline";
import { ShareCard } from "./ShareCard";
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
  const { notify } = useNotifications();
  // the share card is mounted only while the image is prepared
  const [preparing, setPreparing] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const characterName = character?.name ?? "";
  const impact = useRef<ImpactHandle>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  // the aspect colour of the effects (computed before the early return — the effects need it)
  // stable avatar params: the reveal re-renders the scene ~12 times, the avatar (~1700 polygons) must not redraw
  const avatarParams = useMemo(
    () => (character ? computeAvatarParams(character, attributes, characterSkills) : null),
    [character, attributes, characterSkills],
  );
  const aspect = avatarParams ? getAspect(avatarParams.attributeValues) : null;
  const effectColor = aspect ? ATTRIBUTE_COLORS[aspect] : "#ffffff";
  // cold start: the creature's polygon chunk must be on screen before the reveal (else the hit lands on an empty
  // canvas); not loaded in 3 s → the final frame without the reveal
  const assetStatus = useAvatarAssetStatus(
    avatarParams?.evolution.classArchetype ?? null,
    avatarParams?.evolution.level ?? character?.level ?? 1,
  );
  const noReveal = reduce || assetStatus === "failed";
  // the reveal starts when the scene and the creature are on screen
  const frame = useShowcaseTimeline(
    runKey,
    noReveal,
    !isLoading && Boolean(character) && assetStatus === "ready",
  );

  const centerOf = (el: Element | null | undefined) => {
    const r = el?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  };

  // THE HIT (0.4 s): flash + shockwave + 32 particles from the character + shake + vibration
  useEffect(() => {
    if (!frame.colored || noReveal) return;
    const c = centerOf(sceneRef.current?.querySelector('[data-testid="showcase-avatar-body"]'));
    if (!c) return;
    const color = effectColor;
    impact.current?.flash(color, 0.7);
    impact.current?.shockwave(c.x, c.y, color, 240);
    impact.current?.burst(c.x, c.y, { count: 32, colors: [color, "#ffffff", color] });
    shakeElement(sceneRef.current, 8);
    impactVibrate();
  }, [frame.colored, noReveal, effectColor]);

  // every rune: 8 particles at the rune when its slam lands; the last one — a small shake
  useEffect(() => {
    if (frame.litRunes === 0 || noReveal) return;
    const n = frame.litRunes;
    const timer = window.setTimeout(() => {
      const spokes = sceneRef.current?.querySelectorAll<HTMLElement>("[data-spoke]");
      const spoke = spokes?.[n - 1];
      const c = centerOf(spoke?.querySelector("button"));
      const attr = spoke?.dataset.spoke ?? "";
      if (c) {
        impact.current?.burst(c.x, c.y, {
          count: 8,
          colors: [isAttributeKey(attr) ? ATTRIBUTE_COLORS[attr] : "#ffffff", "#ffffff"],
          minDistance: 40,
          maxDistance: 90,
        });
      }
      if (n === 7) shakeElement(sceneRef.current, 4);
    }, 120); // the slam (220 ms) lands at ~55 %
    return () => window.clearTimeout(timer);
  }, [frame.litRunes, noReveal]);

  // the sigil opens with a shockwave from the centre
  useEffect(() => {
    if (!frame.sigil || noReveal) return;
    const c = centerOf(sceneRef.current?.querySelector('[data-testid="attribute-rune-ring"]'));
    if (c) impact.current?.shockwave(c.x, c.y, effectColor, 200);
  }, [frame.sigil, noReveal, effectColor]);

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

      {assetStatus === "loading" ? (
        <div
          className={styles.coldStart}
          data-testid="showcase-cold-start"
          aria-label="Загрузка персонажа"
        >
          <span className={styles.coldPulse} aria-hidden="true" />
        </div>
      ) : (
        <div ref={sceneRef} className={styles.sceneWrap}>
          <ShowcaseScene
            name={character.name}
            className={classLabel}
            avatarParams={avatarParams}
            titleSkill={titleSkill}
            relics={relics}
            stats={stats}
            frame={frame}
            ringSize={Math.min(340, Math.round(window.innerWidth * 0.86))}
            relicSize={40}
            onAvatarClick={() => setRunKey((k) => k + 1)}
            runKey={runKey}
            accentColor={aspectColor}
            still={assetStatus === "failed"}
          />
        </div>
      )}
      <ImpactLayer ref={impact} />

      <footer className={styles.footer}>
        <p className={styles.brand}>Dayforge</p>
        <Button
          variant="secondary"
          onClick={() => setPreparing(true)}
          disabled={preparing}
          data-testid="showcase-save"
        >
          {preparing ? "Готовлю картинку…" : "Сохранить картинку"}
        </Button>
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
