import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (path) => fs.readFileSync(path, 'utf8');
const formats = read('src/constants/ucapsaFormats.ts');
const appearance = read('src/hooks/useMemberAppearance.tsx');
const storage = read('src/services/member-appearance.service.ts');
for (const theme of ['classic', 'red', 'blue', 'green']) {
  assert.ok(formats.includes(`key: '${theme}'`), `Missing Socio palette ${theme}`);
}
assert.ok(formats.includes('getMemberThemeFormat(input.memberTheme ?? DEFAULT_MEMBER_THEME)'),
  'Member theme must not influence admin or trainer permissions.');
assert.ok(storage.includes('storageKeys.memberAppearance(userId)') && storage.includes('userId'),
  'A visual preference must be scoped to the local user.');
assert.ok(storage.includes('LocalStorage.setItem') && storage.includes('LocalStorage.getItem'),
  'The visual preference must persist and restore.');
assert.ok(appearance.includes('readMemberAppearance(userId)') && appearance.includes('saveMemberAppearance(userId, theme)'), 'Hook must call the service boundary.');
assert.ok(read('src/app/_layout.tsx').includes('<MemberAppearanceProvider>'),
  'Appearance provider is missing from the authenticated app.');
const settings = read('src/app/account-settings.tsx');
assert.ok(settings.includes('title="Colores de socio"') && settings.includes("section === 'appearance' && premium"),
  'Only Socios may access the appearance settings.');
for (const path of [
  'src/app/(tabs)/_layout.tsx', 'src/screens/home/HomeExperienceScreen.tsx',
  'src/app/(tabs)/profile.tsx', 'src/app/client/membership.tsx',
  'src/app/account-settings.tsx',
]) {
  assert.ok(read(path).includes('memberTheme'), `Theme not used by ${path}`);
}
assert.ok(read('src/components/domain/MemberCredentialCard.tsx').includes('format?: UcapsaFormat'),
  'Membership card must consume the selected colors.');
const auth = read('src/services/auth.service.ts');
assert.ok(auth.includes('export const AUTH_PASSWORD_MIN_LENGTH = 6;'),
  'Requested six-character password policy must be retained.');
assert.ok(auth.includes('password.length < AUTH_PASSWORD_MIN_LENGTH'),
  'Password policy must be checked in the auth service.');
// Guard against regressions that silently reintroduce the old fixed club colors.
const ambient = read('src/components/layout/UcapsaAmbientBackground.tsx');
assert.ok(!ambient.includes('ucapsaBrand.colors.premiumAction') && !ambient.includes('ucapsaBrand.colors.redDeep'),
  'Club ambient decoration must derive from the active palette.');
const header = read('src/components/layout/ClientPageHeader.tsx');
assert.ok(header.includes('backgroundColor: format.heroBackground') && header.includes('backgroundColor: format.accentDark'),
  'Club header must follow the selected palette.');
const credential = read('src/components/domain/MemberCredentialCard.tsx');
assert.ok(credential.includes('color: format.cardText') && credential.includes('color: format.accentDark'),
  'Member credential text must follow selected colors.');
assert.ok(settings.includes('readClientMembershipSummary, subscribeClientMembershipSummary') && settings.includes('getMembershipEffectiveStatus({'),
  'Appearance access must reflect active Socio membership as well as member role.');
assert.ok(settings.includes('useCommittedClientResource(') && read('src/hooks/useCommittedClientResource.ts').includes('value.scope === userId'),
  'Appearance status may not carry over across accounts.');
console.log('UCAPSA member appearance and six-character auth boundary: PASS');

