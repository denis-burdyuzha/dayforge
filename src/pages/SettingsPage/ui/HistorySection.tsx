import { ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";

import { useCharacter } from "@/entities/character/model/useCharacter";
import { useXpEventFeed } from "@/entities/character/model/useXpEventFeed";
import { Button } from "@/shared/ui/Button/ui/Button";

import styles from "../SettingsPage.module.scss";
import { SettingsSection } from "./SettingsSection";

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "short" });

/** «История»: the archive of the weekly reviews + «Лента событий» (XP, 30 per page) */
export function HistorySection({ userId }: { userId: string }) {
  const { data: character } = useCharacter(userId);
  const feed = useXpEventFeed(character?.id);

  return (
    <SettingsSection id="history" title="История">
      <Link
        to="/app/settings/reviews"
        className={styles.linkRow}
        data-testid="settings-reviews-link"
      >
        <span>Недельные обзоры</span>
        <ChevronRight size={18} aria-hidden="true" />
      </Link>

      <hr className={styles.divider} />

      <h3 className={styles.subTitle}>Лента событий</h3>
      {feed.isLoading ? (
        <p className={styles.hint}>Загружаем…</p>
      ) : feed.isError ? (
        <>
          <p className={styles.message} role="alert">
            Не удалось загрузить ленту
          </p>
          <Button type="button" variant="secondary" onClick={feed.refetch}>
            Повторить
          </Button>
        </>
      ) : feed.events.length === 0 ? (
        <p className={styles.hint} data-testid="event-feed-empty">
          Твои события начнут появляться здесь после первого вечернего отчёта.
        </p>
      ) : (
        <>
          <ul className={styles.eventList} data-testid="event-feed">
            {feed.events.map((ev) => (
              <li key={ev.id} className={styles.eventItem}>
                <span className={styles.eventDate}>{formatDate(ev.createdAt)}</span>
                <span className={styles.eventReason}>
                  {ev.eventDescription ?? ev.reason ?? "Достижение"}
                </span>
                <span className={styles.eventAmount}>+{ev.amount} XP</span>
              </li>
            ))}
          </ul>
          {feed.hasMore && (
            <Button
              type="button"
              variant="secondary"
              fullWidth
              onClick={feed.loadMore}
              disabled={feed.isLoadingMore}
              data-testid="event-feed-more"
            >
              {feed.isLoadingMore ? "Загружаем…" : "Показать ещё"}
            </Button>
          )}
        </>
      )}
    </SettingsSection>
  );
}
