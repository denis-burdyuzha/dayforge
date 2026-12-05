import { useEffect, useRef, useState } from "react";

import { useNotifications } from "@/shared/lib/notifications/context";
import { renderNodeImage, shareFileName, shareOrDownload } from "@/shared/lib/shareImage";
import { Button } from "@/shared/ui/Button/ui/Button";

import type { ShowcaseView } from "../model/useShowcaseView";
import { ShareCard } from "./ShareCard";

export interface ShareImageButtonProps {
  view: ShowcaseView;
  label: string;
  testId: string;
}

/**
 * The showcase share image (1080×1920): the card is mounted only while the image is prepared, then the system share
 * sheet (phone) or a download. Used by the showcase («Сохранить картинку») and the «Мой путь» final card.
 */
export function ShareImageButton({ view, label, testId }: ShareImageButtonProps) {
  const { notify } = useNotifications();
  const [preparing, setPreparing] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const name = view.name;

  useEffect(() => {
    if (!preparing) return;
    let cancelled = false;
    const node = cardRef.current;
    (async () => {
      try {
        if (!node) throw new Error("NO_NODE");
        const blob = await renderNodeImage(node, { width: 1080, height: 1920 });
        if (cancelled) return;
        const result = await shareOrDownload(blob, shareFileName(name), "Мой персонаж в Dayforge");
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
  }, [preparing, name, notify]);

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => setPreparing(true)}
        disabled={preparing}
        data-testid={testId}
      >
        {preparing ? "Готовлю картинку…" : label}
      </Button>
      {preparing && (
        <ShareCard
          ref={cardRef}
          name={view.name}
          className={view.classLabel}
          avatarParams={view.avatarParams}
          titleSkill={view.titleSkill}
          relics={view.relics}
          stats={view.stats}
          aspectColor={view.aspectColor}
        />
      )}
    </>
  );
}
