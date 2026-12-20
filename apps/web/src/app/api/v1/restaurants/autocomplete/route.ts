import { z } from "zod";
import { errorResponse } from "@/lib/api-error";
import { SEARCH_CACHE_CONTROL } from "@/lib/discovery/search-cache";
import { searchService } from "@/lib/discovery/services";

const querySchema = z.object({
  q: z.string().trim().min(1).max(80),
  city: z.string().trim().min(1).max(80).default("nagpur"),
});

export async function GET(request: Request): Promise<Response> {
  try {
    const parsed = querySchema.safeParse(
      Object.fromEntries(new URL(request.url).searchParams),
    );
    if (!parsed.success)
      return Response.json(
        {
          error: {
            code: "INVALID_QUERY",
            message: "Enter a restaurant, cuisine or dish.",
          },
        },
        { status: 400 },
      );
    const results = await searchService.autocomplete(
      parsed.data.city,
      parsed.data.q,
    );
    return Response.json(
      { results },
      {
        headers: {
          "Cache-Control": SEARCH_CACHE_CONTROL,
        },
      },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
