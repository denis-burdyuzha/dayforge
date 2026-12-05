import { Link } from "react-router-dom";

import { ModularAvatar } from "@/entities/character/ui/ModularAvatar";
import { StreakBadge } from "@/entities/character/ui/Streak";
import { Button } from "@/shared/ui/Button/ui/Button";

import { friendAvatarParams, summaryLine } from "../model/friendView";
import { useFriends, useMyFriendCode } from "../model/useFriends";
import { useInvitePost } from "../model/useInvitePost";
import styles from "./FriendsToday.module.scss";

const MAX_FRIENDS = 3;

/** «Позови друга» — no friends yet; the invite post (and its card render) exists only here */
function InvitePrompt() {
  const { data: my } = useMyFriendCode();
  const post = useInvitePost(my?.code);
  return (
    <div className={styles.invite} data-testid="home-friends-invite">
      <p className={styles.inviteText}>Позови друга — вместе прокачиваться веселее</p>
      <Button
        variant="secondary"
        onClick={() => void post.invite()}
        disabled={!post.ready}
        data-testid="home-invite"
      >
        Пригласить
      </Button>
      {post.cardElement}
    </div>
  );
}

/**
 * The home block «Друзья сегодня»: up to 3 friends (the server sorts: done today first, then by streak) — the mini
 * avatar, the name and the day's line; «Все соперники» → the friends section. No friends → the invitation.
 */
export function FriendsToday() {
  const friends = useFriends();
  if (!friends.data) return null;

  return (
    <section className={styles.block} aria-label="Друзья сегодня" data-testid="home-friends">
      <div className={styles.head}>
        <h2 className={styles.title}>Друзья сегодня</h2>
        {friends.data.length > 0 && (
          <Link
            to="/app/rivals?section=friends"
            className={styles.all}
            data-testid="home-friends-all"
          >
            Все соперники
          </Link>
        )}
      </div>
      {friends.data.length === 0 ? (
        <InvitePrompt />
      ) : (
        <ul className={styles.list}>
          {friends.data.slice(0, MAX_FRIENDS).map((f) => (
            <li key={f.userId}>
              <Link
                to={`/app/friends/${f.userId}`}
                className={styles.row}
                data-testid="home-friend-row"
              >
                <span className={styles.avatar} aria-hidden="true">
                  <ModularAvatar params={friendAvatarParams(f)} size={40} />
                </span>
                <span className={styles.body}>
                  <span className={styles.name}>{f.name}</span>
                  <span className={styles.summary}>{summaryLine(f.summary)}</span>
                </span>
                <StreakBadge value={f.streak} active={f.todayDone} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
