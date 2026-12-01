import { useSearchParams } from "react-router-dom";

import { FriendsPage } from "@/features/friends/ui/FriendsPage";
import { LeagueSection } from "@/features/league/ui/LeagueSection";

import styles from "./LeaguePage.module.scss";

type Section = "league" | "friends";

/** The «Лига» tab: «Лига | Друзья» (the section is in the URL: ?section=friends) */
export function LeaguePage() {
  const [params, setParams] = useSearchParams();
  const section: Section = params.get("section") === "friends" ? "friends" : "league";

  const select = (next: Section) =>
    setParams(next === "friends" ? { section: "friends" } : {}, { replace: true });

  return (
    <div className={styles.page}>
      <div className={styles.switch} role="tablist" aria-label="Раздел">
        {(
          [
            ["league", "Лига"],
            ["friends", "Друзья"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={section === id}
            className={section === id ? styles.tabActive : styles.tab}
            onClick={() => select(id)}
            data-testid={`section-${id}`}
          >
            {label}
          </button>
        ))}
      </div>
      {section === "league" ? <LeagueSection /> : <FriendsPage />}
    </div>
  );
}
