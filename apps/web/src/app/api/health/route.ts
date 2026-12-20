export function GET() {
  return Response.json(
    { status: "ok", service: "tablr-web", timestamp: new Date().toISOString() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
