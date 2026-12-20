/** Physical key names are a compatibility contract. Do not rename existing keys. */
const clientReadPrefix = (scope: string) => `ucapsa:client-read:v1:${scope}:`;
const achievementPrefix = (scope: string) => `ucapsa:achievements:v2:${scope}:`;
const reminderPrefix = (scope: string) => `@ucapsa:intro-reminder:${scope}:`;

export const storageKeys = {
  clientReadPrefix,
  clientRead: (scope: string, resource: string) => clientReadPrefix(scope) + resource,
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

/** Only approved keys of one account may enter its protected migration. */
export function accountStorageKeyMatcher(scope: string): (key: string) => boolean {
  if (!scope || /[:/]/.test(scope)) throw new Error('Invalid storage scope.');
  const exact = new Set([
    storageKeys.legacyCustomerValue(scope), storageKeys.home(scope), storageKeys.profile(scope),
    storageKeys.practiceActivity(scope), storageKeys.attendanceOutbox(scope), storageKeys.attendanceRefresh(scope),
    storageKeys.practiceOutbox(scope), storageKeys.valueExposureOutbox(scope),
    storageKeys.memberAppearance(scope), storageKeys.practiceTargetDays(scope), storageKeys.quickHelp(scope),
  ]);
  const prefixes = [
    storageKeys.clientReadPrefix(scope), storageKeys.achievementPrefix(scope),
    storageKeys.reminderPrefix(scope), storageKeys.tabHelp(scope, ''),
  ];
  return key => exact.has(key) || prefixes.some(prefix => key.startsWith(prefix) && key.length > prefix.length);
}
