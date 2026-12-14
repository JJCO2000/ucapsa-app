// Restricted local capture only. Server entitlement is never inferred here;
// the existing RPC adjudicates the deferred operation after verification.
import { readVerifiedLocalUser } from './offline-identity.service';
import { readClientPrograms } from './client-programs.repository';
import { getClientCacheGeneration, assertClientCacheGeneration } from './client-read-cache.service';
import { getProgramEnrollmentDogName } from './programs.domain';
import { createOfflineUuid } from '../utils/offline-id.utils';
import { enqueuePendingPractice } from './practice-outbox.service';
import { buildPracticeOperation } from './practice.domain';
import type { PracticeDifficulty, ProgramEnrollmentWithDetails } from '../types/app.types';

export type OfflinePracticeDraft = {
  userId: string; enrollmentId: string; generation: number; clientEventId: string; startedAt: string;
};
export type OfflinePracticeSubmission = OfflinePracticeDraft & {
  completedAt: string; difficulty: PracticeDifficulty; note: string;
};

export function localPracticePrograms(userId: string, rows: ProgramEnrollmentWithDetails[]) {
  return rows.filter(row => row.enrollment.user_id === userId && row.enrollment.status === 'active');
}

export function beginOfflinePractice(userId: string, enrollmentId: string): OfflinePracticeDraft {
  return { userId, enrollmentId, generation: getClientCacheGeneration(userId),
    clientEventId: createOfflineUuid('practice'), startedAt: new Date().toISOString() };
}

async function readEligibleProgram(input: OfflinePracticeDraft) {
  assertClientCacheGeneration(input.userId,input.generation);
  const snapshot = await readClientPrograms(input.userId);
  const candidates = snapshot?.scope === input.userId
    ? localPracticePrograms(input.userId,snapshot.data).filter(row => row.enrollment.id === input.enrollmentId)
    : [];
  if (candidates.length !== 1) throw new Error('La inscripción activa no está disponible en este dispositivo.');
  const program = candidates[0];
  const grant = await readVerifiedLocalUser();
  if (grant?.user.id !== input.userId || (grant.role !== 'client' && grant.role !== 'member')) {
    throw new Error('No se puede verificar tu cuenta local.');
  }
  assertClientCacheGeneration(input.userId,input.generation);
  return program;
}

export async function queueOfflinePractice(input: OfflinePracticeSubmission): Promise<void> {
  const program = await readEligibleProgram(input);
  const item = buildPracticeOperation({
    ...input, dogId: program.enrollment.dog_id, dogName: getProgramEnrollmentDogName(program),
  });
  // Recheck within the serialized mutation after earlier disk work, so a
  // revoked grant or a newly cancelled enrollment cannot enqueue stale UI.
  await enqueuePendingPractice(item, async () => {
    const current = await readEligibleProgram(input);
    if (current.enrollment.dog_id !== program.enrollment.dog_id) throw new Error('La inscripción cambió.');
    assertClientCacheGeneration(input.userId,input.generation);
  });
}
