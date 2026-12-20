"use client";

import Link from "next/link";
import type { ComponentProps } from "react";

type Props = Omit<ComponentProps<typeof Link>, "onClick"> & {
  outletId: string;
  name: string;
};

export function TrackedRestaurantLink({ outletId, name, ...props }: Props) {
  return (
    <Link
      {...props}
      onClick={() => {
        const key = "tablr:recently-viewed";
        const current = JSON.parse(localStorage.getItem(key) ?? "[]") as {
          id: string;
          name: string;
        }[];
        const next = [
          { id: outletId, name },
          ...current.filter((item) => item.id !== outletId),
        ].slice(0, 3);
        localStorage.setItem(key, JSON.stringify(next));
      }}
    />
  );
}
