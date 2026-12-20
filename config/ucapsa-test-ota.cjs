// Isolated configuration only. The static app.json and existing profiles are
// unchanged; default builds and production never opt in to the TEST channel.
const PROFILE = 'preview-ota';
const CHANNEL = 'ucapsa-test-offline';
const TEST_PACKAGE = 'com.jjcc2000.ucapsaapp.test';

function resolveTestOta(config, env) {
  if (env.UCAPSA_TEST_OTA !== 'true') {
    if (env.EAS_BUILD_PROFILE === PROFILE) throw Error('Missing explicit TEST OTA flag.');
    return config;
  }
  if (env.UCAPSA_TEST_OTA_TARGET !== 'android'
    || (env.EAS_BUILD_PLATFORM && env.EAS_BUILD_PLATFORM !== 'android')
    || (env.EAS_BUILD_PROFILE && env.EAS_BUILD_PROFILE !== PROFILE)
    || env.EXPO_PUBLIC_UCAPSA_OFFLINE_TEST !== 'true'
    || env.EXPO_PUBLIC_UCAPSA_REVIEW_BUILD !== 'false'
    || env.EXPO_PUBLIC_UCAPSA_LIVE_TEST !== 'true'
    || config.name !== 'UCAPSA TEST' || config.android?.package !== TEST_PACKAGE
    || config.android?.allowBackup !== false || config.updates?.enabled !== false
    || !config.extra?.eas?.projectId
    || config.updates?.url !== 'https://u.expo.dev/' + config.extra.eas.projectId) {
    throw Error('TEST OTA configuration denied.');
  }
  return {
    ...config,
    // Native changes force a different runtime; compatible JS-only changes
    // can be delivered without rebuilding the binary.
    runtimeVersion: { policy: 'fingerprint' },
    updates: {
      ...config.updates,
      enabled: true,
      checkAutomatically: 'ON_LOAD',
      useEmbeddedUpdate: true,
      fallbackToCacheTimeout: 0,
    },
  };
}
module.exports = { PROFILE, CHANNEL, TEST_PACKAGE, resolveTestOta };
