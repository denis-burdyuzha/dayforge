import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";

import { profileRepository } from "@/entities/profile/api/profileRepository";
import type { Profile } from "@/entities/profile/model/profileTypes";
import { profileQueryKey } from "@/entities/profile/model/useProfile";
import { publicCharacterRepository } from "@/entities/public-character/api/publicCharacterRepository";
import {
  HANDLE_COOLDOWN_DAYS,
  HANDLE_MAX,
  handleErrorMessage,
  handleFormError,
  normalizeHandle,
  publicCharacterUrl,
} from "@/entities/public-character/model/handle";
import { ogRepository } from "@/features/og/api/ogRepository";
import { COPY_FAILED_MESSAGE, copyText } from "@/shared/lib/copyText";
import { useNotifications } from "@/shared/lib/notifications/context";
import { serverNow } from "@/shared/lib/serverClock";
import { shareText } from "@/shared/lib/shareText";
import { Button } from "@/shared/ui/Button/ui/Button";

import styles from "../SettingsPage.module.scss";

const DAY_MS = 86_400_000;
const dateFormat = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long" });

/**
 * «Публичная страница персонажа» inside «Приватность»: the switch (profiles.public_profile), the handle (set_handle,
 * suggestion from suggest_handle, once per 7 days) and, when on, the link with «Копировать» / «Поделиться».
 * Turning it on without a handle asks for the handle first and turns the page on after saving it.
 */
export function PublicPageSettings({ userId, profile }: { userId: string; profile: Profile }) {
  const queryClient = useQueryClient();
  const { notify } = useNotifications();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(profile.handle ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // the switch was turned on without a handle: save the handle, then turn the page on
  const [enableAfterSave, setEnableAfterSave] = useState(false);

  // no handle yet → offer a free one from the character's name
  useEffect(() => {
    if (profile.handle) return;
    let cancelled = false;
    publicCharacterRepository
      .suggestHandle()
      .then((h) => {
        if (!cancelled && h) setValue((v) => v || h);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [profile.handle]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: profileQueryKey(userId) });

  const nextChange =
    profile.handle && profile.handleChangedAt
      ? new Date(new Date(profile.handleChangedAt).getTime() + HANDLE_COOLDOWN_DAYS * DAY_MS)
      : null;
  const locked = nextChange !== null && nextChange.getTime() > serverNow().getTime();
  const dirty = normalizeHandle(value) !== (profile.handle ?? "");

  async function setPublic(next: boolean) {
    setSaving(true);
    try {
      await profileRepository.updatePublicProfile(userId, next);
      // off: the page preview goes (og_hash is reset by the server on any toggle → on: the home screen re-renders it)
      if (!next) await ogRepository.remove(userId, "character.png").catch(() => undefined);
      await refresh();
      notify(next ? "Страница персонажа открыта" : "Страница персонажа скрыта", "success");
    } catch {
      notify("Не удалось сохранить — проверь связь", "error");
    } finally {
      setSaving(false);
    }
  }

  function toggle(next: boolean) {
    if (next && !profile.handle) {
      setEnableAfterSave(true);
      setError(null);
      inputRef.current?.focus();
      return;
    }
    void setPublic(next);
  }

  async function saveHandle(e: FormEvent) {
    e.preventDefault();
    const formError = handleFormError(value);
    if (formError) {
      setError(formError);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = await publicCharacterRepository.setHandle(normalizeHandle(value));
      setValue(saved);
      if (enableAfterSave) {
        await profileRepository.updatePublicProfile(userId, true);
        setEnableAfterSave(false);
        notify("Ник сохранён, страница открыта", "success");
      } else {
        notify("Ник сохранён", "success");
      }
      await refresh();
    } catch (err) {
      setError(handleErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const url = profile.handle ? publicCharacterUrl(profile.handle) : null;

  async function copy() {
    if (!url) return;
    if (await copyText(url)) notify("Ссылка скопирована", "success");
    else notify(COPY_FAILED_MESSAGE, "error");
  }

  async function share() {
    if (!url) return;
    const outcome = await shareText(url);
    if (outcome === "copied") notify("Ссылка скопирована", "success");
    if (outcome === "failed") notify(COPY_FAILED_MESSAGE, "error");
  }

  return (
    <div className={styles.publicBlock} data-testid="public-page-settings">
      <div className={styles.switchRow}>
        <label htmlFor={`${id}-switch`} className={styles.label}>
          Публичная страница персонажа
        </label>
        <input
          id={`${id}-switch`}
          type="checkbox"
          role="switch"
          className={styles.switch}
          checked={profile.publicProfile || enableAfterSave}
          disabled={saving}
          onChange={(e) => toggle(e.target.checked)}
          aria-describedby={`${id}-public-hint`}
          data-testid="public-toggle"
        />
      </div>
      <p id={`${id}-public-hint`} className={styles.hint}>
        По ссылке видны персонаж, уровень, титул, реликвии и общие цифры. Отчёты, планы и названия
        квестов не видны никому.
      </p>

      <form className={styles.inlineForm} onSubmit={(e) => void saveHandle(e)}>
        <label htmlFor={`${id}-handle`} className={styles.label}>
          Ник
        </label>
        <div className={styles.handleRow}>
          <span className={styles.handlePrefix} aria-hidden="true">
            @
          </span>
          <input
            ref={inputRef}
            id={`${id}-handle`}
            className={styles.input}
            value={value}
            maxLength={HANDLE_MAX}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => {
              setValue(e.target.value.toLowerCase());
              setError(null);
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={`${id}-handle-hint`}
            data-testid="handle-input"
          />
        </div>
        {error && (
          <p className={styles.fieldError} role="alert" data-testid="handle-error">
            {error}
          </p>
        )}
        {enableAfterSave && !profile.handle && (
          <p className={styles.message} data-testid="handle-first">
            Сначала выбери ник — по нему откроется страница.
          </p>
        )}
        <p id={`${id}-handle-hint`} className={styles.hint}>
          Латинские буквы, цифры и _, 3–20 символов. Можно менять раз в 7 дней
          {locked && nextChange ? ` — следующая смена после ${dateFormat.format(nextChange)}` : ""}.
        </p>
        {(dirty || !profile.handle) && (
          <Button
            type="submit"
            variant="secondary"
            disabled={saving || value.trim() === "" || (locked && dirty)}
            data-testid="handle-save"
          >
            {enableAfterSave ? "Сохранить ник и открыть страницу" : "Сохранить ник"}
          </Button>
        )}
      </form>

      {profile.publicProfile && url && (
        <div className={styles.inlineForm} data-testid="public-link">
          <a className={styles.publicUrl} href={url} target="_blank" rel="noreferrer">
            {url}
          </a>
          <div className={styles.buttonRow}>
            <Button variant="secondary" onClick={() => void copy()} data-testid="public-copy">
              Копировать
            </Button>
            <Button variant="secondary" onClick={() => void share()} data-testid="public-share">
              Поделиться
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
