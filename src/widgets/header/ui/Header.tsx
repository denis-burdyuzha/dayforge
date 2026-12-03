import { useNavigate } from "react-router-dom";

import { useAppState } from "@/entities/auth/model/useAppState";
import { useCharacter } from "@/entities/character/model/useCharacter";
import { serverNow, SIM_BADGE_THRESHOLD_MS } from "@/shared/lib/serverClock";
import { useServerOffset } from "@/shared/lib/useServerClock";
import { Avatar } from "@/shared/ui/Avatar/ui/Avatar";
import { Badge } from "@/shared/ui/Badge/ui/Badge";

import styles from "./Header.module.scss";

// short: the badge shares the header row with the brand and the profile button on a 360 px screen
const simDateFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export function Header() {
  const navigate = useNavigate();
  const { session } = useAppState();
  const userId = session?.user?.id;

  // Reuses the same TanStack Query cache as HomePage — no duplicate request
  const { data: character } = useCharacter(userId);
  // the simulator's virtual time is on: the server clock is far from the device clock
  const offset = useServerOffset();
  const simulated = Math.abs(offset) > SIM_BADGE_THRESHOLD_MS;

  return (
    <header className={styles.header}>
      <div className={styles.container}>
        {/* ── Brand ────────────────────────────────── */}
        <span className={styles.brand}>DAYFORGE</span>
        {simulated && (
          <span
            className={styles.simBadge}
            title="Включено виртуальное время симулятора"
            data-testid="sim-badge"
          >
            SIM · {simDateFormat.format(serverNow())}
          </span>
        )}

        {/* ── Profile: opens the settings ───────────── */}
        {character && (
          <button
            className={styles.characterBtn}
            onClick={() => navigate("/app/settings")}
            aria-label={`Профиль и настройки: ${character.name}, уровень ${character.level}`}
            data-testid="profile-btn"
          >
            <Avatar size="sm" />
            <span className={styles.characterName} data-testid="header-name">
              {character.name}
            </span>
            <Badge variant="primary" className={styles.levelBadge}>
              Lv.&nbsp;{character.level}
            </Badge>
          </button>
        )}
      </div>
    </header>
  );
}
