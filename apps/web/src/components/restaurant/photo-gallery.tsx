"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";

export type GalleryPhoto = {
  id: string;
  url: string;
  alt: string;
};

export function PhotoGallery({
  name,
  photos,
}: {
  name: string;
  photos: GalleryPhoto[];
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const triggerRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const lastOpenedIndex = useRef<number | null>(null);

  const count = photos.length;

  const closeLightbox = () => {
    setActiveIndex(null);
    const restoreIndex = lastOpenedIndex.current;
    if (restoreIndex !== null) {
      setTimeout(() => triggerRefs.current[restoreIndex]?.focus(), 0);
    }
  };

  useEffect(() => {
    if (activeIndex === null) return;
    closeButtonRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setActiveIndex(null);
        const restoreIndex = lastOpenedIndex.current;
        if (restoreIndex !== null) {
          setTimeout(() => triggerRefs.current[restoreIndex]?.focus(), 0);
        }
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setActiveIndex((current) =>
          current === null ? 0 : (current + 1) % count,
        );
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        setActiveIndex((current) =>
          current === null ? 0 : (current - 1 + count) % count,
        );
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [activeIndex, count]);

  function openLightbox(index: number) {
    lastOpenedIndex.current = index;
    setActiveIndex(index);
  }

  if (count === 0) return null;
  const visible = photos.slice(0, 5);
  const activePhoto = activeIndex !== null ? photos[activeIndex] : null;

  return (
    <section aria-label={`${name} photo gallery`} className="res-gallery">
      <div className="res-gallery-grid">
        {visible.map((photo, index) => (
          <button
            key={photo.id}
            ref={(node) => {
              triggerRefs.current[index] = node;
            }}
            type="button"
            className={
              index === 0
                ? "res-gallery-item res-gallery-hero"
                : "res-gallery-item"
            }
            onClick={() => openLightbox(index)}
            aria-label={`Open photo ${index + 1} of ${count}: ${photo.alt}`}
          >
            <Image
              src={photo.url}
              alt={photo.alt}
              width={index === 0 ? 720 : 360}
              height={index === 0 ? 480 : 240}
              loading={index === 0 ? "eager" : "lazy"}
              unoptimized
            />
          </button>
        ))}
      </div>
      {count > 5 && (
        <button
          type="button"
          className="secondary-button"
          onClick={() => openLightbox(0)}
        >
          View all {count} photos
        </button>
      )}

      {activePhoto && activeIndex !== null && (
        <div
          className="res-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`${name} photo viewer, photo ${activeIndex + 1} of ${count}`}
        >
          <button
            type="button"
            className="res-modal-scrim"
            tabIndex={-1}
            aria-label="Close photo viewer"
            onClick={closeLightbox}
          />
          <div className="res-modal-panel">
            <div className="res-modal-header">
              <span>
                Photo {activeIndex + 1} of {count}
              </span>
              <button
                ref={closeButtonRef}
                type="button"
                className="secondary-button"
                onClick={closeLightbox}
                aria-label="Close photo viewer"
              >
                Close
              </button>
            </div>
            <div className="res-lightbox-stage">
              <Image
                src={activePhoto.url}
                alt={activePhoto.alt}
                width={960}
                height={640}
                unoptimized
              />
            </div>
            <p className="res-modal-caption">{activePhoto.alt}</p>
            <div className="res-modal-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() =>
                  setActiveIndex((activeIndex - 1 + count) % count)
                }
                aria-label="Previous photo"
              >
                Previous
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setActiveIndex((activeIndex + 1) % count)}
                aria-label="Next photo"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
