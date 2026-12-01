import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link, useParams } from "react-router-dom";

import { weekRangeLabel } from "@/entities/league";
import { useWeekReview, useWeekReviewList } from "@/features/weekly-review/model/useWeekReview";
import { WeekReviewCard } from "@/features/weekly-review/ui/WeekReviewCard";
import { Button } from "@/shared/ui/Button/ui/Button";
import { EmptyState } from "@/shared/ui/EmptyState/ui/EmptyState";
import { ErrorState } from "@/shared/ui/ErrorState/ui/ErrorState";
import { Loading } from "@/shared/ui/Loading/ui/Loading";

import styles from "./WeekReviewsPage.module.scss";

/** /app/settings/reviews — past weeks with data, newest first */
export function WeekReviewsPage() {
  const list = useWeekReviewList();
  return (
    <div className={styles.page}>
      <Link to="/app/settings" className={styles.back}>
        <ChevronLeft size={18} aria-hidden="true" />
        Настройки
      </Link>
      <h1 className={styles.title}>Недельные обзоры</h1>
      {list.isLoading ? (
        <Loading label="Загружаем недели…" />
      ) : list.isError ? (
        <ErrorState
          title="Не удалось загрузить обзоры"
          description="Проверь связь и попробуй ещё раз."
          action={
            <Button variant="secondary" onClick={() => void list.refetch()}>
              Повторить
            </Button>
          }
        />
      ) : list.data && list.data.length > 0 ? (
        <ul className={styles.list} data-testid="week-review-list">
          {list.data.map((week) => (
            <li key={week}>
              <Link to={`/app/settings/reviews/${week}`} className={styles.row}>
                <span>Неделя {weekRangeLabel(week)}</span>
                <ChevronRight size={18} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          title="Пока пусто"
          description="Обзор появится после первой недели с отчётами или выполненными квестами."
        />
      )}
    </div>
  );
}

/** /app/settings/reviews/:weekStart — the same review card as on the first open of a new week */
export function WeekReviewDetailPage() {
  const { weekStart } = useParams();
  const valid = weekStart && /^\d{4}-\d{2}-\d{2}$/.test(weekStart) ? weekStart : null;
  const review = useWeekReview(valid);
  return (
    <div className={styles.page}>
      <Link to="/app/settings/reviews" className={styles.back}>
        <ChevronLeft size={18} aria-hidden="true" />
        Все недели
      </Link>
      {review.isLoading ? (
        <Loading label="Загружаем обзор…" />
      ) : review.isError || !review.data ? (
        <ErrorState title="Не удалось загрузить обзор" description="Вернись к списку недель." />
      ) : (
        <WeekReviewCard review={review.data} variant="page" />
      )}
    </div>
  );
}
