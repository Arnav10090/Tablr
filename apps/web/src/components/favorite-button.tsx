"use client";

import { useEffect, useState } from "react";
import { wishlistStore } from "@/lib/wishlist";

export function FavoriteButton({
  outletId,
  name,
}: {
  outletId: string;
  name: string;
}) {
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    wishlistStore.has(outletId).then((value) => {
      if (active) setSaved(value);
    });
    return () => {
      active = false;
    };
  }, [outletId]);

  async function toggle() {
    const next = await wishlistStore.toggle(outletId);
    setSaved(next);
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
