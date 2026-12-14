import type { Announcement, ProgramClassCancellation, ProgramSchedule, UcapsaProgram } from '../types/app.types';
import { isProgramScheduleActiveOnDate } from '../services/programs.domain';
import { toDateKey } from './events.utils';

export type ClassOccurrence = {
  id: string;
  schedule: ProgramSchedule;
  program: UcapsaProgram | null;
  dateKey: string;
  cancellation?: ProgramClassCancellation | null;
};

export function announcementDateKey(announcement: Announcement): string | null {
  if (announcement.event?.start_date) return toDateKey(announcement.event.start_date);
  if (announcement.announcement_date) return toDateKey(announcement.announcement_date);
  return toDateKey(announcement.created_at);
}

function getCancellationKey(scheduleId: string, dateKey: string) {
  return `${scheduleId}:${dateKey}`;
}

export function expandClassOccurrences(
  schedules: ProgramSchedule[],
  programs: UcapsaProgram[],
  dateKeys: readonly string[],
  cancellations: ProgramClassCancellation[] = [],
): ClassOccurrence[] {
  const programById = new Map(programs.map((program) => [program.id, program]));
  const cancellationByKey = new Map(
    cancellations.filter((item) => !item.restored_at)
      .map((item) => [getCancellationKey(item.schedule_id, item.cancellation_date), item]),
  );
  const items: ClassOccurrence[] = [];
  for (const dateKey of dateKeys) {
    for (const schedule of schedules) {
      // Canonical business rule from programs.domain, also used by Admin.
      if (!isProgramScheduleActiveOnDate(schedule, dateKey)) continue;
      items.push({
        id: `${schedule.id}-${dateKey}`,
        schedule,
        program: programById.get(schedule.program_id) ?? null,
        dateKey,
        cancellation: cancellationByKey.get(getCancellationKey(schedule.id, dateKey)) ?? null,
      });
    }
  }
  return items;
}
