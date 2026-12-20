import { z } from "zod";
import { errorResponse } from "@/lib/api-error";
import { LIVE_INVENTORY_CACHE_CONTROL } from "@/lib/discovery/search-cache";
import { getLiveOutletAvailability } from "@/lib/restaurant/availability";
import { formatIstDateKey } from "@/lib/restaurant/hours";

const querySchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  partySize: z.coerce.number().int().min(1).max(20).default(2),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ outletId: string }> },
): Promise<Response> {
  try {
    const { outletId } = await context.params;
    const parsed = querySchema.safeParse(
      Object.fromEntries(new URL(request.url).searchParams),
    );
    if (!parsed.success) {
      return Response.json(
        {
          error: {
            code: "INVALID_QUERY",
            message: "Provide a valid date (YYYY-MM-DD) and party size (1–20).",
          },
        },
        {
          status: 400,
          headers: { "Cache-Control": LIVE_INVENTORY_CACHE_CONTROL },
        },
      );
    }
    const dateKey = parsed.data.date ?? formatIstDateKey(new Date());
    const result = await getLiveOutletAvailability(
      outletId,
      dateKey,
      parsed.data.partySize,
    );
    if (!result) {
      return Response.json(
        {
          error: {
            code: "NOT_FOUND",
            message: "Restaurant not found.",
          },
        },
        {
          status: 404,
          headers: { "Cache-Control": LIVE_INVENTORY_CACHE_CONTROL },
        },
      );
    }
    return Response.json(result, {
      headers: {
        // BK-11: live outlet inventory is never shared-cached.
        "Cache-Control": LIVE_INVENTORY_CACHE_CONTROL,
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
