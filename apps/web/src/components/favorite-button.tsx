"use client";

import { useEffect, useState } from "react";

const STORAGE_KEY = "tablr:favorites";
export function FavoriteButton({
  outletId,
  name,
}: {
  outletId: string;
  name: string;
}) {
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    const ids = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "[]",
    ) as string[];
    setSaved(ids.includes(outletId));
  }, [outletId]);
  function toggle() {
    const ids = new Set(
      JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]") as string[],
    );
    if (ids.has(outletId)) ids.delete(outletId);
    else ids.add(outletId);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
    setSaved(ids.has(outletId));
  }
  return (
    <button
      type="button"
      className="save-button"
      aria-label={`${saved ? "Remove" : "Save"} ${name}`}
      aria-pressed={saved}
      onClick={toggle}
    >
      {saved ? "♥" : "♡"}
    </button>
  );
}
