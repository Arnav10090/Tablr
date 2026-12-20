import { z } from "zod";
import { errorResponse } from "@/lib/api-error";
import { searchService } from "@/lib/discovery/services";

const querySchema = z.object({
  city: z.string().trim().min(1).max(80).default("nagpur"),
  q: z.string().trim().max(100).optional(),
  cuisine: z.string().trim().max(60).optional(),
  price: z.enum(["budget", "mid", "premium"]).optional(),
  rating: z.coerce.number().min(1).max(5).optional(),
  distanceKm: z.coerce.number().min(1).max(100).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lon: z.coerce.number().min(-180).max(180).optional(),
  locality: z.string().trim().min(1).max(80).optional(),
  hasOffers: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
  amenity: z.array(z.string().trim().max(40)).optional(),
  sort: z
    .enum(["relevance", "rating", "distance", "price", "popularity", "offer"])
    .optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  time: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  partySize: z.coerce.number().int().min(1).max(20).optional(),
  page: z.coerce.number().int().min(1).default(1),
});

export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const record: Record<string, string | string[]> =
      Object.fromEntries(params);
    if (params.has("amenity")) record.amenity = params.getAll("amenity");
    const parsed = querySchema.safeParse(record);
    if (!parsed.success)
      return Response.json(
        {
          error: {
            code: "INVALID_QUERY",
            message: "Some search filters are invalid.",
          },
        },
        { status: 400 },
      );
    return Response.json(await searchService.search(parsed.data), {
      headers: {
        // Maximum 30s staleness (15s fresh + 15s stale-while-revalidate) per BK-11.
        "Cache-Control": "public, max-age=15, stale-while-revalidate=15",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
