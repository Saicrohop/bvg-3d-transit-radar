const fs = require('node:fs/promises');
const path = require('node:path');
const {
  AndroidConfig,
  createRunOncePlugin,
  withAndroidManifest,
  withDangerousMod,
} = require('@expo/config-plugins');

function withLocalhostNetworkSecurity(config) {
  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const projectRoot = modConfig.modRequest.platformProjectRoot;
      const resourceDirectory = path.join(projectRoot, 'app', 'src', 'main', 'res', 'xml');
      const source = path.join(__dirname, 'network_security_config.xml');
      const destination = path.join(resourceDirectory, 'network_security_config.xml');

      await fs.mkdir(resourceDirectory, { recursive: true });
      await fs.copyFile(source, destination);
      return modConfig;
    },
  ]);

  config = withAndroidManifest(config, (modConfig) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(modConfig.modResults);
    application.$['android:networkSecurityConfig'] = '@xml/network_security_config';
    return modConfig;
  });

  return config;
}

module.exports = createRunOncePlugin(
  withLocalhostNetworkSecurity,
  'with-localhost-network-security',
  '1.0.0',
);
