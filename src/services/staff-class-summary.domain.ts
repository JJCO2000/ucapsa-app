import type { ProgramClassCancellation, ProgramSchedule, UcapsaProgram } from '../types/app.types';
import type { Database } from '../types/database.types';
import { isProgramScheduleActiveOnDate } from './programs.domain';

/** Both official summary RPCs use this same read contract. */
export type StaffClassSummaryRow = {
  scheduleId: string;
  programCode: string;
  programName: string;
  programLevel: string;
  scheduleName: string;
  startTime: string;
  eligibleCount: number;
  confirmedCount: number;
  declinedCount: number;
  noResponseCount: number;
};

type OfficialSummaryRow = Database['public']['Functions']['get_staff_class_rsvp_summary']['Returns'][number];
export function normalizeStaffClassSummary(row: OfficialSummaryRow): StaffClassSummaryRow {
  return {
    scheduleId:row.schedule_id, programCode:row.program_code, programName:row.program_name,
    programLevel:row.program_level, scheduleName:row.schedule_name, startTime:String(row.start_time ?? '').slice(0,5),
    eligibleCount:Number(row.eligible_count ?? 0), confirmedCount:Number(row.confirmed_count ?? 0),
    declinedCount:Number(row.declined_count ?? 0), noResponseCount:Number(row.no_response_count ?? 0),
  };
}

type ScheduleLabel = Pick<StaffClassSummaryRow, 'scheduleId' | 'programCode' | 'programName' | 'scheduleName' | 'startTime'>;
export type StaffOfficialClassGroup = ScheduleLabel & {
  rosterKnown: true;
  eligibleCount: number;
  confirmedCount: number;
  declinedCount: number;
  noResponseCount: number;
  levels: Array<{ label: string; eligibleCount: number; confirmedCount: number }>;
};
export type StaffPublicClassGroup = ScheduleLabel & { rosterKnown: false };
export type StaffClassGroup = StaffOfficialClassGroup | StaffPublicClassGroup;
const levelLabels = ['Básico', 'Intermedio', 'Avanzado'];
const sortGroups = <T extends ScheduleLabel>(groups: T[]) => groups.sort((a,b) =>
  a.startTime.localeCompare(b.startTime) || a.programCode.localeCompare(b.programCode));
const levelLabel = (level: string) => level === 'medio' ? levelLabels[1] : level === 'avanzado' ? levelLabels[2] : levelLabels[0];

function classSchedules(schedules: ProgramSchedule[], programs: UcapsaProgram[], cancellations: ProgramClassCancellation[], dateKey: string): ScheduleLabel[] {
  const activePrograms = new Map(programs.filter(p => p.is_active && ['puppy','comandos'].includes(p.code)).map(p => [p.id,p]));
  const cancelled = new Set(cancellations.filter(c => !c.restored_at && c.cancellation_date === dateKey).map(c => c.schedule_id));
  return sortGroups(schedules.flatMap(schedule => {
    const program = activePrograms.get(schedule.program_id);
    if (!program || cancelled.has(schedule.id) || !isProgramScheduleActiveOnDate(schedule,dateKey)) return [];
    return [{ scheduleId:schedule.id, programCode:program.code, programName:program.name, scheduleName:schedule.name, startTime:String(schedule.start_time).slice(0,5) }];
  }));
}

/** Public schedule rows intentionally do not contain a roster count, even zero. */
export function groupPublicStaffSchedules(schedules: ProgramSchedule[], programs: UcapsaProgram[], cancellations: ProgramClassCancellation[], dateKey: string): StaffPublicClassGroup[] {
  return classSchedules(schedules,programs,cancellations,dateKey).map(item => ({...item,rosterKnown:false}));
}

/** Only a successful official roster result may establish zero enrollment. */
export function groupOfficialStaffClasses(rows: StaffClassSummaryRow[], schedules: ProgramSchedule[], programs: UcapsaProgram[], cancellations: ProgramClassCancellation[], dateKey: string, includeEmptyCommandLevels = false): StaffOfficialClassGroup[] {
  const groups = new Map<string,StaffOfficialClassGroup>();
  for (const row of rows) {
    const key = `${row.scheduleId}:${row.programCode}:${row.startTime}`;
    const label = levelLabel(row.programLevel);
    const group: StaffOfficialClassGroup = groups.get(key) ?? {
      scheduleId:row.scheduleId, programCode:row.programCode, programName:row.programName, scheduleName:row.scheduleName, startTime:row.startTime,
      rosterKnown:true,eligibleCount:0,confirmedCount:0,declinedCount:0,noResponseCount:0,levels:[],
    };
    group.eligibleCount += row.eligibleCount;
    group.confirmedCount += row.confirmedCount;
    group.declinedCount += row.declinedCount;
    group.noResponseCount += row.noResponseCount;
    if (row.programCode === 'comandos') {
      const existing = group.levels.find(l => l.label === label);
      if (existing) { existing.eligibleCount += row.eligibleCount; existing.confirmedCount += row.confirmedCount; }
      else group.levels.push({label,eligibleCount:row.eligibleCount,confirmedCount:row.confirmedCount});
    }
    groups.set(key,group);
  }
  const known = new Set([...groups.values()].map(g=>g.scheduleId));
  for (const item of classSchedules(schedules,programs,cancellations,dateKey)) {
    if (known.has(item.scheduleId)) continue;
    known.add(item.scheduleId);
    groups.set(`${item.scheduleId}:${item.programCode}:${item.startTime}`,{
      ...item,rosterKnown:true,eligibleCount:0,confirmedCount:0,declinedCount:0,noResponseCount:0,
      levels:includeEmptyCommandLevels && item.programCode==='comandos' ? levelLabels.map(label=>({label,eligibleCount:0,confirmedCount:0})) : [],
    });
  }
  return sortGroups([...groups.values()].map(group=>({...group,levels:[...group.levels].sort((a,b)=>levelLabels.indexOf(a.label)-levelLabels.indexOf(b.label))})));
}
