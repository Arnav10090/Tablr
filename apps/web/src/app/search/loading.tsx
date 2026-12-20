export default function SearchLoading() {
  return (
    <main className="page-shell" aria-busy="true" aria-live="polite">
      <h1 className="visually-hidden">Loading restaurants</h1>
      <div className="skeleton-filter" aria-hidden="true" />
      <div className="restaurant-grid" aria-hidden="true">
        {Array.from({ length: 6 }, (_, index) => (
          <article className="restaurant-card skeleton-card" key={index}>
            <div className="skeleton-photo" />
            <div className="skeleton-lines">
              <span />
              <span />
              <span />
            </div>
          </article>
        ))}
      </div>
    </main>
  );
}
