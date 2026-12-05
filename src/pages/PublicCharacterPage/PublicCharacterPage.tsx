import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { useAppState } from "@/entities/auth/model/useAppState";
import { ATTRIBUTE_COLORS, getAspect } from "@/entities/character/model/aspect";
import { characterClasses } from "@/entities/character/model/classes";
import { formName } from "@/entities/character/model/formNames";
import { assetTierForLevel } from "@/entities/character/ui/ModularAvatar/tierFx";
import { DIVISIONS } from "@/entities/league/model/leagueTypes";
import { AwardsBadge } from "@/entities/league/ui/AwardsBadge";
import { DivisionBadge } from "@/entities/league/ui/DivisionBadge";
import { useProfile } from "@/entities/profile/model/useProfile";
import { publicCharacterRepository } from "@/entities/public-character/api/publicCharacterRepository";
import { normalizeHandle } from "@/entities/public-character/model/handle";
import {
  publicAvatarParams,
  type PublicCharacter,
  publicStats,
  publicTitleSkill,
} from "@/entities/public-character/model/publicCharacter";
import { ShowcaseStage } from "@/features/showcase/ui/ShowcaseStage";
import { aspectBackground } from "@/shared/lib/aspectBackground";
import { Button } from "@/shared/ui/Button/ui/Button";
import { LoadingScreen } from "@/shared/ui/LoadingScreen/LoadingScreen";

import styles from "./PublicCharacterPage.module.scss";

const publicCharacterKey = (handle: string) => ["public-character", handle] as const;

/**
 * /c/:handle — public, works signed in and out. The character in the showcase reveal (someone else's: no saving),
 * the numbers, division and seals. The owner sees «Это твоя страница» and the privacy settings; a private or unknown
 * handle → «Персонаж скрыт или не найден».
 */
export function PublicCharacterPage() {
  const { handle: rawHandle = "" } = useParams();
  const handle = normalizeHandle(rawHandle);
  const { appState, session } = useAppState();
  const userId =
    appState === "ready" || appState === "needs-onboarding" ? session?.user?.id : undefined;
  const { data: myProfile } = useProfile(userId);
  const isOwner = Boolean(myProfile?.handle && myProfile.handle === handle);

  const query = useQuery({
    queryKey: publicCharacterKey(handle),
    queryFn: () => publicCharacterRepository.getPublicCharacter(handle),
    retry: 1,
    staleTime: 60_000,
  });

  if (appState === "loading" || query.isLoading) return <LoadingScreen />;
  if (query.isError || !query.data) {
    return <HiddenScreen failed={query.isError} isOwner={isOwner} appState={appState} />;
  }
  return (
    <CharacterScreen character={query.data} handle={handle} isOwner={isOwner} appState={appState} />
  );
}

type AppState = ReturnType<typeof useAppState>["appState"];

/** The main button: guests create their own character; players go to the app */
function MainAction({ appState }: { appState: AppState }) {
  const navigate = useNavigate();
  if (appState === "ready") {
    return (
      <Button size="lg" fullWidth onClick={() => navigate("/app")} data-testid="public-open-app">
        Открыть Dayforge
      </Button>
    );
  }
  return (
    <Button size="lg" fullWidth onClick={() => navigate("/onboarding")} data-testid="public-create">
      Создать своего персонажа
    </Button>
  );
}

function OwnerActions() {
  const navigate = useNavigate();
  return (
    <>
      <p className={styles.ownerNote} data-testid="public-owner-note">
        Это твоя страница
      </p>
      <Button
        variant="secondary"
        fullWidth
        onClick={() => navigate("/app/settings#privacy")}
        data-testid="public-privacy-settings"
      >
        Настройки публичности
      </Button>
    </>
  );
}

/** «Мой путь» (the owner) / «Путь персонажа» (anyone else) → /c/:handle/path */
function PathButton({ handle, own }: { handle: string; own: boolean }) {
  const navigate = useNavigate();
  return (
    <Button
      variant="secondary"
      fullWidth
      onClick={() => navigate(`/c/${handle}/path`)}
      data-testid="public-path"
    >
      {own ? "Мой путь" : "Путь персонажа"}
    </Button>
  );
}

function CharacterScreen({
  character,
  handle,
  isOwner,
  appState,
}: {
  character: PublicCharacter;
  handle: string;
  isOwner: boolean;
  appState: AppState;
}) {
  const avatarParams = useMemo(() => publicAvatarParams(character), [character]);
  const aspect = getAspect(avatarParams.attributeValues);
  const aspectColor = aspect ? ATTRIBUTE_COLORS[aspect] : null;
  const charClass = characterClasses.find((c) => c.id === character.classId);
  const classLabel = charClass
    ? `${charClass.avatarIcon} ${charClass.name} · ${formName(charClass.id, assetTierForLevel(character.level))} · ${character.level} уровень`
    : `${character.level} уровень`;

  return (
    <main
      className={styles.page}
      style={aspectBackground(aspectColor)}
      data-testid="public-character"
    >
      <ShowcaseStage
        name={character.name}
        classLabel={classLabel}
        avatarParams={avatarParams}
        titleSkill={publicTitleSkill(character)}
        titleDetails={false}
        relics={character.relics}
        stats={publicStats(character)}
        aspectColor={aspectColor}
      />

      <div className={styles.league} data-testid="public-league">
        <DivisionBadge division={character.division} aspectColor={aspectColor} size={32} />
        <span className={styles.leagueText}>{DIVISIONS[character.division].name}</span>
        <AwardsBadge count={character.leagueAwardsCount} seals={character.seals} />
      </div>

      <footer className={styles.footer}>
        <PathButton handle={handle} own={isOwner} />
        {isOwner ? <OwnerActions /> : <MainAction appState={appState} />}
        <p className={styles.brand}>Dayforge</p>
      </footer>
    </main>
  );
}

function HiddenScreen({
  failed,
  isOwner,
  appState,
}: {
  failed: boolean;
  isOwner: boolean;
  appState: AppState;
}) {
  return (
    <main className={styles.hiddenPage}>
      <div className={styles.card} data-testid="public-hidden">
        <p className={styles.logo}>DAYFORGE</p>
        <h1 className={styles.title}>
          {failed ? "Не удалось открыть страницу" : "Персонаж скрыт или не найден"}
        </h1>
        <p className={styles.text}>
          {failed
            ? "Проверь связь и открой ссылку ещё раз."
            : isOwner
              ? "Твоя страница сейчас скрыта — включи её в настройках."
              : "Владелец мог скрыть страницу или сменить ник."}
        </p>
        {isOwner ? <OwnerActions /> : <MainAction appState={appState} />}
      </div>
    </main>
  );
}
