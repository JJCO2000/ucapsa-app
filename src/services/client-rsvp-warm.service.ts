import { readClientPrograms } from './client-programs.repository';
import { readLocalNextProgramSessions } from './program-next-session.service';
import { syncClientClassRsvp } from './client-class-rsvp.repository';
import { assertClientCacheGeneration, getClientCacheGeneration } from './client-read-cache.service';

// Only next occurrences of active enrollments. Never enumerate historical dates
// or bypass the existing single-occurrence RPC with a direct table query.
export async function warmNextClientClassRsvps(userId:string) {
  const generation=getClientCacheGeneration(userId);
  const programs=await readClientPrograms(userId);
  if(!programs)return;
  const rows=programs.data.filter(row=>row.enrollment.user_id===userId&&row.enrollment.status==='active');
  const local=await readLocalNextProgramSessions(userId,rows);
  if(!local)return;
  assertClientCacheGeneration(userId,generation);
  // Bound simultaneous RPCs without introducing timers/polling.
  const sessions=Object.values(local.sessions);
  for(let offset=0;offset<sessions.length;offset+=4) {
    assertClientCacheGeneration(userId,generation);
    await Promise.allSettled(sessions.slice(offset,offset+4).map(session=>syncClientClassRsvp(userId,session.enrollmentId,session.dateKey)));
  }
}
