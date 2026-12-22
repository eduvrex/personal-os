import { NextResponse, type NextRequest } from "next/server";

import { ensureCourse } from "@/lib/courses";
import { createTask, queryTasks, toTaskDTO } from "@/lib/tasks";
import { isUuid, optDateKey, optNum, optTime, strArray, ValidationError } from "@/lib/validate";

const URGENCIES = ["inbox", "today", "week", "later"];

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const status = sp.get("status");
  try {
    const tasks = await queryTasks({
      status: status === "open" || status === "done" ? status : null,
      domain: sp.get("domain"),
      urgency: sp.get("urgency"),
      course: sp.get("course"),
    });
    return NextResponse.json(tasks);
  } catch (e) {
    return NextResponse.json({ error: errMsg(e) }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const title = String(body?.title ?? "").trim();
  if (!title) {
    return NextResponse.json({ error: "Title is required." }, { status: 400 });
  }
  if (title.length > 500) {
    return NextResponse.json({ error: "Title is capped at 500 characters." }, { status: 400 });
  }
  if (typeof body?.course === "string" && body.course.length > 200) {
    return NextResponse.json({ error: "Course name is capped at 200 characters." }, { status: 400 });
  }

  const DOMAINS = ["school", "personal", "work", "finance", "akrov"];
  const domain = DOMAINS.includes(String(body?.domain)) ? String(body.domain) : "personal";
  const urgency = URGENCIES.includes(body?.urgency) ? body.urgency : "today";

  // Optional due date (also surfaces the task on the calendar), time, tags, estimate.
  let dueDate: string | null;
  let dueTime: string | null;
  let tags: string[];
  let timeEstimate: number | null;
  try {
    dueDate = optDateKey(body?.due_date, "due_date");
    dueTime = optTime(body?.due_time, "due_time");
    tags = strArray(body?.tags, "tags", 20, 40);
    timeEstimate = optNum(body?.time_estimate_min, "time_estimate_min", 0, 10_000);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof ValidationError ? e.message : "Invalid body." },
      { status: 400 },
    );
  }

  try {
    // Resolve the course: explicit id wins, else create/find by name.
    let entityId: string | null =
      typeof body?.course_id === "string" && isUuid(body.course_id) ? body.course_id : null;
    if (!entityId && typeof body?.course === "string" && body.course.trim()) {
      entityId = await ensureCourse(body.course);
    }

    const row = await createTask({
      title,
      domain,
      urgency,
      key: Boolean(body?.key),
      tags,
      time_estimate_min: timeEstimate,
      entity_id: entityId,
      due_date: dueDate,
      due_time: dueTime,
    });

    return NextResponse.json(toTaskDTO(row, null), { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: errMsg(e) }, { status: 500 });
  }
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : "Unexpected error.";
}
