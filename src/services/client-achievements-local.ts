import { devWarn } from '../lib/client-diagnostics';
import { PROGRAM_COMPLETION_ACHIEVEMENT_CODES } from '../constants/programCompletion';
import type { ProgramEnrollmentWithDetails } from '../types/app.types';
import { getTrainingAttendanceAchievementTarget, mergeDefinitionsWithStoredAchievements, type AchievementDefinition, type UserAchievement } from './achievements.domain';
import { clientReadKeys, readClientResource, subscribeClientResourceSnapshot, type CachedResource } from './client-read-cache.service';

export type AchievementCatalog = { definitions: AchievementDefinition[]; awards: UserAchievement[] };
type Snapshot = CachedResource<AchievementCatalog>;

export function validateAchievementCatalog(value: AchievementCatalog, userId: string): AchievementCatalog {
  if (!value || !Array.isArray(value.definitions) || !Array.isArray(value.awards)
    || !value.definitions.every(d => d && typeof d.code === 'string' && d.code && typeof d.title === 'string' && typeof d.icon === 'string' && typeof d.unlocked_title === 'string' && Number.isFinite(d.sort_order) && d.is_active === true)
    || !value.awards.every(a => a && a.user_id === userId && typeof a.id === 'string' && a.id && typeof a.achievement_code === 'string' && (a.dog_id === null || typeof a.dog_id === 'string') && Number.isFinite(Date.parse(a.awarded_at)))
    || new Set(value.definitions.map(d => d.code)).size !== value.definitions.length
    || new Set(value.awards.map(a => a.id)).size !== value.awards.length) throw Error('Invalid achievement catalog.');
  return value;
}
function accept(snapshot: Snapshot | null, userId: string): Snapshot | null {
  if (!snapshot || snapshot.scope !== userId || snapshot.resource !== clientReadKeys.achievementCatalog || !Number.isFinite(Date.parse(snapshot.saved_at))) return null;
  try { validateAchievementCatalog(snapshot.data,userId); return snapshot; } catch(error) { devWarn('Invalid local achievement catalog.',error); return null; }
}
export async function readClientAchievementCatalog(userId: string) {
  return accept(await readClientResource<AchievementCatalog>(userId,clientReadKeys.achievementCatalog),userId);
}
export function subscribeClientAchievementCatalog(userId: string, listener: (value: Snapshot) => void) {
  return subscribeClientResourceSnapshot<AchievementCatalog>(userId,clientReadKeys.achievementCatalog,snapshot=>{
    const valid=accept(snapshot,userId);
    if(valid)listener(valid);
  });
}
// Do not infer awards from progress: only the persisted official award unlocks.
export function projectClientAchievements(catalog: AchievementCatalog, dogId: string|null, programs?: ProgramEnrollmentWithDetails[]) {
  const definitions=[...catalog.definitions].sort((a,b)=>a.sort_order-b.sort_order || a.code.localeCompare(b.code));
  const awards=[...catalog.awards].sort((a,b)=>Date.parse(b.awarded_at)-Date.parse(a.awarded_at));
  if(dogId===null)return mergeDefinitionsWithStoredAchievements(definitions,awards,null);
  const eligible=definitions.filter(d=>PROGRAM_COMPLETION_ACHIEVEMENT_CODES.some(code=>code===d.code)||getTrainingAttendanceAchievementTarget(d.code)!==null);
  const total=programs?.filter(p=>p.enrollment.dog_id===dogId).reduce((sum,p)=>sum+p.attendances.length,0);
  return mergeDefinitionsWithStoredAchievements(eligible,awards.filter(a=>a.dog_id===dogId),dogId).map(item=>{
    const target=getTrainingAttendanceAchievementTarget(item.definition.code);
    return target!==null&&total!==undefined?{...item,progressCurrent:Math.min(total,target),progressTarget:target}:item;
  });
}
