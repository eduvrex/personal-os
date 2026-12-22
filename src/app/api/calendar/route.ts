import { NextResponse, type NextRequest } from "next/server";
import { buildCalendar } from "@/lib/calendar";
import { optIsoDate, ValidationError } from "@/lib/validate";

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  let from: string | null;
  let to: string | null;
  try {
    from = optIsoDate(sp.get("from"), "from");
    to = optIsoDate(sp.get("to"), "to");
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof ValidationError ? e.message : "Invalid range." },
      { status: 400 },
    );
  }
  try {
    return NextResponse.json(await buildCalendar(from ?? undefined, to ?? undefined));
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Unexpected error." },
      { status: 500 },
    );
  }
}
