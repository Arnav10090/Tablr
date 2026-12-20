import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { db } from "@tablr/db";
import { searchService } from "@/lib/discovery/services";

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const collection = await db.collection.findUnique({
    where: { slug },
    include: { city: true },
  });
  return {
    title: collection
      ? `${collection.title} in ${collection.city.name} | Tablr`
      : "Restaurant collection | Tablr",
    robots: collection ? undefined : { index: false, follow: false },
    alternates: { canonical: `/collections/${slug}` },
  };
}

export default async function CollectionPage({ params }: Props) {
  const { slug } = await params;
  const collection = await db.collection.findUnique({
    where: { slug },
    include: {
      city: true,
      outlets: { select: { outlet: { select: { id: true } } } },
    },
  });
  if (!collection) notFound();
  const result = await searchService.search({
    city: collection.city.slug,
    sort: "popularity",
  });
  const ids = new Set(collection.outlets.map(({ outlet }) => outlet.id));
  return (
    <main className="page-shell">
      <p className="eyebrow">CURATED IN {collection.city.name.toUpperCase()}</p>
      <h1>{collection.title}</h1>
      <p>{collection.description}</p>
      <p>
        <Link href={`/${collection.city.slug}/restaurants`}>
          Explore all of {collection.city.name}
        </Link>
      </p>
      <div className="restaurant-grid">
        {result.items
          .filter((item) => ids.has(item.id))
          .map((item) => (
            <article key={item.id}>
              <h2>
                <Link
                  href={`/restaurants/${collection.city.slug}/${item.slug}`}
                >
                  {item.name}
                </Link>
              </h2>
              <p>
                {item.locality} · ★ {item.rating.toFixed(1)}
              </p>
            </article>
          ))}
      </div>
    </main>
  );
}
