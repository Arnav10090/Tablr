"use client";

import { useEffect, useId, useRef, useState } from "react";

type Suggestion = { label: string; kind: string };

export function SearchAutocomplete({
  city,
  initialValue = "",
}: {
  city: string;
  initialValue?: string;
}) {
  const id = useId();
  const [value, setValue] = useState(initialValue);
  const [options, setOptions] = useState<Suggestion[]>([]);
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (value.trim().length < 2) {
      setOptions([]);
      setOpen(false);
      return;
    }
    timer.current = setTimeout(async () => {
      const params = new URLSearchParams({ q: value, city });
      const response = await fetch(
        `/api/v1/restaurants/autocomplete?${params.toString()}`,
      );
      if (!response.ok) return;
      const data = (await response.json()) as { results: Suggestion[] };
      setOptions(data.results);
      setActive(-1);
      setOpen(true);
    }, 150);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [city, value]);

  function choose(index: number) {
    const option = options[index];
    if (option) {
      setValue(option.label);
      setOpen(false);
    }
  }

  return (
    <div style={{ position: "relative", flex: 1 }}>
      <label className="visually-hidden" htmlFor={`${id}-input`}>
        Restaurant, cuisine, dish or area
      </label>
      <input
        id={`${id}-input`}
        name="q"
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open && options.length > 0}
        aria-controls={`${id}-listbox`}
        aria-activedescendant={
          active >= 0 ? `${id}-option-${active}` : undefined
        }
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && options.length) {
            event.preventDefault();
            setActive((index) => (index + 1) % options.length);
          }
          if (event.key === "ArrowUp" && options.length) {
            event.preventDefault();
            setActive((index) => (index <= 0 ? options.length - 1 : index - 1));
          }
          if (event.key === "Enter" && active >= 0) {
            event.preventDefault();
            choose(active);
          }
          if (event.key === "Escape") setOpen(false);
        }}
        onBlur={() => window.setTimeout(() => setOpen(false), 100)}
        placeholder="Restaurant, cuisine, dish or area"
      />
      {open && options.length > 0 && (
        <div id={`${id}-listbox`} role="listbox" className="autocomplete-list">
          {options.map((option, index) => (
            <button
              key={`${option.kind}-${option.label}`}
              id={`${id}-option-${index}`}
              type="button"
              role="option"
              aria-selected={active === index}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(index)}
            >
              {option.label}
              <span>{option.kind}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
