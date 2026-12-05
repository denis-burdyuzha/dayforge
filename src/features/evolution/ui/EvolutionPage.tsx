import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";

import { useAppState } from "@/entities/auth/model/useAppState";
import { useCharacterData } from "@/entities/character/model/useCharacterData";
import { evolutionRepository } from "@/entities/evolution/api/evolutionRepository";
import type { Evolution, EvolutionFrame } from "@/entities/evolution/model/evolution";
import { useProfile } from "@/entities/profile/model/useProfile";
import { publicCharacterRepository } from "@/entities/public-character/api/publicCharacterRepository";
import { normalizeHandle, publicCharacterUrl } from "@/entities/public-character/model/handle";
import { daysOnTheWay } from "@/features/showcase/model/showcaseStats";
import { useShowcaseView } from "@/features/showcase/model/useShowcaseView";
import { ShareImageButton } from "@/features/showcase/ui/ShareImageButton";
import { COPY_FAILED_MESSAGE } from "@/shared/lib/copyText";
import { useNotifications } from "@/shared/lib/notifications/context";
import { shareText } from "@/shared/lib/shareText";
import { Button } from "@/shared/ui/Button/ui/Button";
import { LoadingScreen } from "@/shared/ui/LoadingScreen/LoadingScreen";

import styles from "./EvolutionPage.module.scss";
import { EvolutionReplay } from "./EvolutionReplay";

/**
 * No snapshot yet → the current character as the only frame; `day` — the same «N дней в пути» as the showcase /
 * public page show (not 1: an account can be days old before its first snapshot)
 */
function currentFrame(
  day: number,
  level: number,
  attributes: Record<string, number>,
): EvolutionFrame {
  return {
    day: Math.max(1, day),
    level,
    tier: 1,
    attributes,
    aspect: null,
    relics: [],
    caption: "Начало пути",
    events: [],
  };
}

function Shell({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return (
    <main className={styles.page} data-testid="evolution-page">
      <button
        type="button"
        className={styles.close}
        onClick={onClose}
        aria-label="Закрыть"
        data-testid="evolution-close"
      >
        <X size={24} aria-hidden="true" />
      </button>
      {children}
    </main>
  );
}

/** «Поделиться» of the final card: the link to the public page */
function ShareLinkButton({ url }: { url: string }) {
  const { notify } = useNotifications();
  async function share() {
    const outcome = await shareText(url);
    if (outcome === "copied") notify("Ссылка скопирована", "success");
    if (outcome === "failed") notify(COPY_FAILED_MESSAGE, "error");
  }
  return (
    <Button variant="secondary" onClick={() => void share()} data-testid="evolution-share">
      Поделиться
    </Button>
  );
}

function useClose(fallback: string) {
  const navigate = useNavigate();
  return () => {
    if (window.history.length > 1) navigate(-1);
    else navigate(fallback, { replace: true });
  };
}

function Unavailable({ onClose, failed }: { onClose: () => void; failed: boolean }) {
  return (
    <Shell onClose={onClose}>
      <div className={styles.message} data-testid="evolution-unavailable">
        <h1 className={styles.title}>
          {failed ? "Не удалось загрузить путь" : "Путь скрыт или не найден"}
        </h1>
        <p className={styles.text}>
          {failed
            ? "Проверь связь и попробуй ещё раз."
            : "Владелец мог скрыть страницу или сменить ник."}
        </p>
        <Button variant="secondary" onClick={onClose}>
          Назад
        </Button>
      </div>
    </Shell>
  );
}

/** /app/path — «Мой путь» of the signed-in user (from the showcase) */
export function MyEvolutionPage() {
  const { session } = useAppState();
  const userId = session?.user?.id;
  const close = useClose("/app/showcase");
  const query = useQuery({
    queryKey: ["evolution", "mine", userId ?? ""],
    queryFn: () => evolutionRepository.getMine(),
    enabled: Boolean(userId),
    staleTime: 60_000,
  });
  const { character, attributes, isLoading } = useCharacterData(userId);
  const { data: profile } = useProfile(userId);
  const { view: showcaseView } = useShowcaseView(userId);

  if (query.isLoading || isLoading) return <LoadingScreen />;
  if (query.isError || !query.data || !character) {
    return <Unavailable onClose={close} failed={query.isError} />;
  }
  const evolution: Evolution =
    query.data.frames.length > 0
      ? query.data
      : {
          ...query.data,
          frames: [
            currentFrame(
              daysOnTheWay(character.createdAt),
              character.level,
              Object.fromEntries(attributes.map((a) => [a.code, a.value])),
            ),
          ],
        };
  // the public page is on → share its link, else the showcase image
  const share =
    profile?.publicProfile && profile.handle ? (
      <ShareLinkButton url={publicCharacterUrl(profile.handle)} />
    ) : showcaseView ? (
      <ShareImageButton view={showcaseView} label="Поделиться" testId="evolution-share" />
    ) : null;
  return (
    <Shell onClose={close}>
      <EvolutionReplay
        name={evolution.name}
        classId={evolution.classId}
        frames={evolution.frames}
        summary={evolution.summary}
        own
        share={share}
      />
    </Shell>
  );
}

/** /c/:handle/path — the path of a public character (anyone with the link; the owner sees it as «Мой путь») */
export function PublicEvolutionPage() {
  const { handle: rawHandle = "" } = useParams();
  const handle = normalizeHandle(rawHandle);
  const { appState, session } = useAppState();
  const userId =
    appState === "ready" || appState === "needs-onboarding" ? session?.user?.id : undefined;
  const { data: myProfile } = useProfile(userId);
  const own = Boolean(myProfile?.handle && myProfile.handle === handle);
  const close = useClose(`/c/${handle}`);

  const query = useQuery({
    queryKey: ["evolution", "public", handle],
    queryFn: () => evolutionRepository.getPublic(handle),
    retry: 1,
    staleTime: 60_000,
  });
  // only for a path without snapshots yet: the current character is the one frame
  const needCurrent = Boolean(query.data && query.data.frames.length === 0);
  const current = useQuery({
    queryKey: ["public-character", handle],
    queryFn: () => publicCharacterRepository.getPublicCharacter(handle),
    enabled: needCurrent,
    staleTime: 60_000,
  });

  if (appState === "loading" || query.isLoading || (needCurrent && current.isLoading)) {
    return <LoadingScreen />;
  }
  if (query.isError || !query.data) return <Unavailable onClose={close} failed={query.isError} />;
  let frames = query.data.frames;
  if (frames.length === 0) {
    if (!current.data) return <Unavailable onClose={close} failed={current.isError} />;
    frames = [currentFrame(current.data.daysInPath, current.data.level, current.data.attributes)];
  }
  return (
    <Shell onClose={close}>
      <EvolutionReplay
        name={query.data.name}
        classId={query.data.classId}
        frames={frames}
        summary={query.data.summary}
        own={own}
        share={<ShareLinkButton url={publicCharacterUrl(handle)} />}
      />
    </Shell>
  );
}
