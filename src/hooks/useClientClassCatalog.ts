import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { devWarn } from '../lib/client-diagnostics';
import { getClientCacheGeneration } from '../services/client-read-cache.service';
import { readClientPrograms, subscribeClientPrograms, syncClientPrograms } from '../services/client-programs.repository';
import { readClientClassSchedules, subscribeClientClassSchedules, syncClientClassSchedules } from '../services/client-class-schedules.repository';
import { resolveNextProgramSessions } from '../services/program-next-session.service';

type Programs = NonNullable<Awaited<ReturnType<typeof readClientPrograms>>>;
type Schedules = NonNullable<Awaited<ReturnType<typeof readClientClassSchedules>>>;
type Catalog = { scope: string; generation: number; programs: Programs | null; schedules: Schedules | null; ready: boolean };

// UI only consumes committed snapshots, including writes from attendance repair
// or foreground synchronization. The network never produces UI state directly.
export function useClientClassCatalog(userId: string | null, canSync: boolean) {
  const [stored, setStored] = useState<Catalog | null>(null);
  const generation = userId ? getClientCacheGeneration(userId) : 0;
  const identity = useRef({ userId, generation, canSync });
  identity.current = { userId, generation, canSync };
  const current = stored?.scope === userId && stored.generation === generation ? stored : null;

  const refresh = useCallback(async () => {
    if (!userId || !canSync || identity.current.userId !== userId || !identity.current.canSync
      || getClientCacheGeneration(userId) !== generation) return;
    const results = await Promise.allSettled([syncClientPrograms(userId), syncClientClassSchedules(userId)]);
    for (const result of results) if (result.status === 'rejected') devWarn('Class catalog synchronization deferred.', result.reason);
  }, [userId, generation, canSync]);

  useFocusEffect(useCallback(() => {
    if (!userId) return;
    let active = true;
    let programPublished = false;
    let schedulePublished = false;
    const valid = () => active && identity.current.userId === userId
      && identity.current.generation === generation && getClientCacheGeneration(userId) === generation;
    const update = (patch: Partial<Catalog>) => {
      if (!valid()) return;
      setStored(previous => {
        if (!valid()) return previous;
        const base = previous?.scope === userId && previous.generation === generation
          ? previous : { scope: userId, generation, programs: null, schedules: null, ready: false };
        return { ...base, ...patch };
      });
    };
    const stopPrograms = subscribeClientPrograms(userId, snapshot => {
      if (!valid() || snapshot.scope !== userId) return;
      programPublished = true;
      update({ programs: snapshot });
    });
    const stopSchedules = subscribeClientClassSchedules(userId, snapshot => {
      if (!valid() || snapshot.scope !== userId) return;
      schedulePublished = true;
      update({ schedules: { ...snapshot, legacy: false } });
    });
    void Promise.allSettled([readClientPrograms(userId), readClientClassSchedules(userId)]).then(([programs, schedules]) => {
      if (!valid()) return;
      if (!programPublished && programs.status === 'fulfilled' && programs.value?.scope === userId) update({ programs: programs.value });
      if (!schedulePublished && schedules.status === 'fulfilled' && schedules.value?.scope === userId) update({ schedules: schedules.value });
      if (programs.status === 'rejected') devWarn('Local class catalog unavailable.', programs.reason);
      if (schedules.status === 'rejected') devWarn('Local class schedule unavailable.', schedules.reason);
      update({ ready: true });
      // Unknown data is distinct from a committed empty collection. Only a
      // verified remote session may synchronize; no network request while local-only.
      void refresh();
    });
    return () => { active = false; stopPrograms(); stopSchedules(); };
  }, [userId, generation, refresh]));

  const rows = current?.programs?.data ?? [];
  const schedules = current?.schedules;
  const nextSessions = schedules ? resolveNextProgramSessions(rows, {
    timeline: schedules.data.schedules, cancellations: schedules.data.cancellations,
  }) : {};
  return { rows, ready: current?.ready ?? false, programs: current?.programs ?? null,
    schedules: schedules ?? null, nextSessions, refresh };
}
