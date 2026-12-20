"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";

export type MenuPhotoItem = {
  id: string;
  url: string;
  alt: string;
  updatedAt: string;
};

const ZOOM_STEPS = [1, 1.5, 2, 2.5];

export function MenuViewer({
  restaurantName,
  items,
}: {
  restaurantName: string;
  items: MenuPhotoItem[];
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [zoomStep, setZoomStep] = useState(0);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const triggerRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const lastIndexRef = useRef<number | null>(null);

  useEffect(() => {
    if (activeIndex === null) return;
    closeButtonRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setActiveIndex(null);
        const restore = lastIndexRef.current;
        if (restore !== null) {
          setTimeout(() => triggerRefs.current[restore]?.focus(), 0);
        }
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [activeIndex]);

  function openViewer(index: number) {
    lastIndexRef.current = index;
    setZoomStep(0);
    setActiveIndex(index);
  }

  function closeViewer() {
    setActiveIndex(null);
    const restore = lastIndexRef.current;
    if (restore !== null) {
      setTimeout(() => triggerRefs.current[restore]?.focus(), 0);
    }
  }

  if (items.length === 0) {
    return (
      <section aria-labelledby="menu-heading" className="res-section">
        <h2 id="menu-heading">Menu</h2>
        <p className="muted-text">Menu photos have not been uploaded yet.</p>
      </section>
    );
  }

  const active = activeIndex !== null ? items[activeIndex] : null;
  const zoom = ZOOM_STEPS[zoomStep] ?? 1;

  return (
    <section aria-labelledby="menu-heading" className="res-section">
      <div className="res-section-head">
        <h2 id="menu-heading">Menu</h2>
        <span className="muted-text">
          Tap a menu page to zoom · {items.length}{" "}
          {items.length === 1 ? "page" : "pages"}
        </span>
      </div>
      <div className="res-menu-grid">
        {items.map((item, index) => (
          <button
            key={item.id}
            ref={(node) => {
              triggerRefs.current[index] = node;
            }}
            type="button"
            className="res-menu-card"
            onClick={() => openViewer(index)}
          >
            <Image
              src={item.url}
              alt={`${restaurantName} menu page ${index + 1}: ${item.alt}`}
              width={420}
              height={300}
              loading="lazy"
              unoptimized
            />
            <span className="res-menu-caption">
              Featured dishes: {item.alt}
            </span>
          </button>
        ))}
      </div>

      {active && (
        <div
          className="res-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`${restaurantName} menu zoom viewer`}
        >
          <button
            type="button"
            className="res-modal-scrim"
            tabIndex={-1}
            aria-label="Close menu viewer"
            onClick={closeViewer}
          />
          <div className="res-modal-panel res-menu-modal">
            <div className="res-modal-header">
              <span>Zoom: {Math.round(zoom * 100)}%</span>
              <div className="res-modal-actions">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setZoomStep((s) => Math.max(0, s - 1))}
                  disabled={zoomStep === 0}
                  aria-label="Zoom out menu"
                >
                  −
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setZoomStep(0)}
                  aria-label="Reset menu zoom"
                >
                  100%
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() =>
                    setZoomStep((s) => Math.min(ZOOM_STEPS.length - 1, s + 1))
                  }
                  disabled={zoomStep === ZOOM_STEPS.length - 1}
                  aria-label="Zoom in menu"
                >
                  +
                </button>
                <button
                  ref={closeButtonRef}
                  type="button"
                  className="secondary-button"
                  onClick={closeViewer}
                  aria-label="Close menu viewer"
                >
                  Close
                </button>
              </div>
            </div>
            <div className="res-menu-zoom-viewport">
              <div
                className="res-menu-zoom-inner"
                style={{ transform: `scale(${zoom})` }}
              >
                <Image
                  src={active.url}
                  alt={`${restaurantName} menu: ${active.alt}`}
                  width={840}
                  height={600}
                  unoptimized
                />
              </div>
            </div>
            <p className="res-modal-caption">Menu highlights: {active.alt}</p>
          </div>
        </div>
      )}
    </section>
  );
}
