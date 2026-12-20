"use client";

import { useRouter } from "next/navigation";
import type { FormEvent, ReactNode } from "react";

export function SearchFormShell({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const router = useRouter();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const params = new URLSearchParams();
    for (const [key, value] of formData.entries()) {
      const text = typeof value === "string" ? value.trim() : "";
      if (text) params.append(key, text);
    }
    router.push(`/search?${params.toString()}`);
  }

  return (
    <form
      action="/search"
      method="get"
      className={className}
      onSubmit={handleSubmit}
    >
      {children}
    </form>
  );
}
