import { X } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { useAppState } from "@/entities/auth/model/useAppState";
import { useProfile } from "@/entities/profile/model/useProfile";
import { publicCharacterUrl } from "@/entities/public-character/model/handle";
import { aspectBackground } from "@/shared/lib/aspectBackground";
import { COPY_FAILED_MESSAGE } from "@/shared/lib/copyText";
import { useNotifications } from "@/shared/lib/notifications/context";
import { shareText } from "@/shared/lib/shareText";
import { Button } from "@/shared/ui/Button/ui/Button";
import { LoadingScreen } from "@/shared/ui/LoadingScreen/LoadingScreen";

import { useShowcaseView } from "../model/useShowcaseView";
import { ShareImageButton } from "./ShareImageButton";
import styles from "./Showcase.module.scss";
import { ShowcaseStage } from "./ShowcaseStage";

/** /app/showcase — the character in full screen: a ~3 s reveal, a tap on the character replays it */
export function ShowcasePage() {
  const navigate = useNavigate();
  const { session } = useAppState();
  const userId = session?.user?.id;
  const { view, isLoading } = useShowcaseView(userId);
  const { data: profile } = useProfile(userId);
  const { notify } = useNotifications();

  if (isLoading || !view) return <LoadingScreen />;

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
    <div className={styles.page} style={aspectBackground(view.aspectColor)} data-testid="showcase">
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
        name={view.name}
        classLabel={view.classLabel}
        avatarParams={view.avatarParams}
        titleSkill={view.titleSkill}
        relics={view.relics}
        stats={view.stats}
        aspectColor={view.aspectColor}
      />

      <footer className={styles.footer}>
        <p className={styles.brand}>Dayforge</p>
        <div className={styles.footerActions}>
          <ShareImageButton view={view} label="Сохранить картинку" testId="showcase-save" />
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
    </div>
  );
}
