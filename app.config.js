const { resolveTestOta } = require('./config/ucapsa-test-ota.cjs');
module.exports = ({ config }) => resolveTestOta(config, process.env);
