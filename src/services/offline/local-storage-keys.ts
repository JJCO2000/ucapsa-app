import type { AppRole } from '../../types/app.types';

/** Physical key names are a compatibility contract. Do not rename existing keys. */
const clientReadPrefix = (scope: string) => `ucapsa:client-read:v1:${scope}:`;
const staffReadPrefix = (scope: string) => `ucapsa:staff-read:v1:${scope}:`;
const achievementPrefix = (scope: string) => `ucapsa:achievements:v2:${scope}:`;
const reminderPrefix = (scope: string) => `@ucapsa:intro-reminder:${scope}:`;

export const storageKeys = {
  clientReadPrefix,
  staffReadPrefix,
  staffRead: (scope: string, role: string, resource: string, variant: string) => staffReadPrefix(scope) + role + ':' + resource + ':' + encodeURIComponent(variant),
  clientRead: (scope: string, resource: string) => clientReadPrefix(scope) + resource,
  protectedPaymentOverview: (scope: string) => clientReadPrefix(scope) + 'payment-overview-protected-v1',
  legacyCustomerValue: (scope: string) => `ucapsa:customer-value:v1:${scope}`,
  home: (scope: string) => `ucapsa:home:v1:${scope}`,
  achievementPrefix,
  achievement: (scope: string, dogId: string | null) => achievementPrefix(scope) + (dogId ?? 'all'),
  profile: (scope: string) => `ucapsa:profile-cache:v1:${scope}`,
  practiceActivity: (scope: string) => `ucapsa:practice-activity:v1:${scope}`,
  attendanceOutbox: (scope: string) => `ucapsa:attendance-outbox:v1:${scope}`,
  attendanceRefresh: (scope: string) => `ucapsa:attendance-refresh:v1:${scope}`,
  practiceOutbox: (scope: string) => `ucapsa:practice-pending:v1:${scope}`,
  valueExposureOutbox: (scope: string) => `ucapsa:value-exposure-outbox:v1:${scope}`,
  protectedStorageRecord: (scope: string) => `ucapsa.protected-storage.v1.${scope}`, // SecureStore only.
  protectedStorageInstallMarker: (scope: string) => `ucapsa:protected-storage-install:v1:${scope}`,
  identityGrant: 'ucapsa.offline.customer.v2', // SecureStore, never the ordinary store.
  identityInstallMarker: 'ucapsa:offline-customer-install:v2',
  legacyIdentity: 'ucapsa:offline-last-verified-user:v1',
  expoPushToken: 'ucapsa:expoPushToken',
  reminderPrefix,
  reminder: (scope: string, date: string) => reminderPrefix(scope) + date,
  memberAppearance: (scope: string) => `@ucapsa/member-appearance/${scope}`,
  practiceTargetDays: (scope: string) => `ucapsa:practice-target-days:${scope}`,
  quickHelp: (scope: string) => `ucapsa-quick-help-v1:${scope}`,
  tabHelp: (scope: string, tab: string) => `ucapsa-tab-help-v1:${scope}:${tab}`,
  publicAnnouncements: 'ucapsa:public-announcements:repository:v1',
  publicSnapshot: (id: string) => `ucapsa:public-snapshot:${id}`,
  restaurantMenu: '@ucapsa:restaurant-menu:v1',
} as const;

// One definition of the exact and prefixed key shapes for migration and routing.
const exactAccountKeys = [
  storageKeys.legacyCustomerValue, storageKeys.home, storageKeys.profile,
  storageKeys.practiceActivity, storageKeys.attendanceOutbox, storageKeys.attendanceRefresh,
  storageKeys.practiceOutbox, storageKeys.valueExposureOutbox, storageKeys.memberAppearance,
  storageKeys.practiceTargetDays, storageKeys.quickHelp,
];
const prefixedAccountKeys = [
  storageKeys.clientReadPrefix, storageKeys.staffReadPrefix, storageKeys.achievementPrefix, storageKeys.reminderPrefix,
  (scope: string) => storageKeys.tabHelp(scope, ''),
];

/** Only approved keys of one account may enter its protected migration. */
export function accountStorageKeyMatcher(scope: string): (key: string) => boolean {
  if (!scope || /[:/]/.test(scope)) throw new Error('Invalid storage scope.');
  const exact = new Set(exactAccountKeys.map(build => build(scope)));
  const prefixes = prefixedAccountKeys.map(build => build(scope));
  return key => exact.has(key) || prefixes.some(prefix => key.startsWith(prefix) && key.length > prefix.length);
}

// Inverse of the same registry. Never classify a public or auth key as
// private just because it happens to contain a UUID.
const placeholder = '@@scope@@';
const scopedShapes = [...exactAccountKeys.map(build => ({ build, prefixed: false })), ...prefixedAccountKeys.map(build => ({ build, prefixed: true }))].map(({build,prefixed}) => {
  const [before,after] = build(placeholder).split(placeholder);
  return { before,after,prefixed };
});
export function accountStorageKeyScope(key: string): string | null {
  for (const { before, after, prefixed } of scopedShapes) {
    if (!key.startsWith(before)) continue;
    const rest = key.slice(before.length);
    const end = prefixed ? rest.indexOf(after) : rest.length;
    // Classify even malformed private keys so the protected router never
    // falls back to plaintext for those names. Validity is checked on open.
    return end < 0 ? rest : rest.slice(0,end);
  }
  return null;
}

// New protected-only records must not be imported from the plaintext source.
export function legacyAccountStorageKeyMatcher(scope: string): (key: string) => boolean {
  const permits = accountStorageKeyMatcher(scope);
  return key => permits(key) && key !== storageKeys.protectedPaymentOverview(scope) && !key.startsWith(staffReadPrefix(scope));
}

const adminRoles: readonly AppRole[] = ['admin', 'super_admin'];
// Resource authorization is independent of screen visibility.
export const staffResourceRoles = {
  'admin-classes': adminRoles,
  'admin-schedule-timeline': adminRoles,
  'admin-customer-attendance-context': adminRoles,
  'admin-followups': adminRoles,
  'admin-exam-catalog': adminRoles,
  'admin-exam-detail': adminRoles,
  'admin-exam-attempts': adminRoles,
  'admin-exam-attempt-detail': adminRoles,
  'staff-class-roster': ['trainer', ...adminRoles] as readonly AppRole[],
  'staff-exam-catalog': ['trainer', ...adminRoles] as readonly AppRole[],
  'staff-exam-attempt': ['trainer', ...adminRoles] as readonly AppRole[],
  'admin-directory': adminRoles,
  'admin-customer-record': adminRoles,
  'admin-payments': adminRoles,
  'admin-home': adminRoles,
  'admin-tomorrow': adminRoles,
  'trainer-home': ['trainer'] as readonly AppRole[],
} as const;
export type StaffResource = keyof typeof staffResourceRoles;

// A malformed staff key is private but never authorized.
export function protectedStaffKeyRole(key: string): string | null {
  if (!key.startsWith(staffReadPrefix('').slice(0,-1))) return null;
  const scope = accountStorageKeyScope(key);
  const parts = scope ? key.slice(staffReadPrefix(scope).length).split(':') : [];
  const [role, resource, variant] = parts;
  return parts.length === 3 && variant && Object.prototype.hasOwnProperty.call(staffResourceRoles, resource)
    && staffResourceRoles[resource as StaffResource].includes(role as AppRole) ? role : '';
}

