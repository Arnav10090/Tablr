"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type RecentItem = { id: string; name: string };

export function RecentlyViewed() {
  const [items, setItems] = useState<RecentItem[]>([]);
  useEffect(() => {
    try {
      const stored = JSON.parse(
        localStorage.getItem("tablr:recently-viewed") ?? "[]",
      ) as RecentItem[];
      setItems(stored.slice(0, 3));
    } catch {
      setItems([]);
    }
  }, []);
  if (!items.length) return <p>Restaurant pages you open will appear here.</p>;
  return (
    <ul>
      {items.map((item) => (
        <li key={item.id}>
          <Link href={`/search?q=${encodeURIComponent(item.name)}`}>
            {item.name}
          </Link>
        </li>
      ))}
    </ul>
  );
}
