declare const require: (moduleName: string) => unknown;
declare const __dirname: string;

const fileSystem = require('fs') as {
  existsSync(path: string): boolean;
  readFileSync(path: string, encoding: string): string;
};
const pathModule = require('path') as {
  join(...paths: string[]): string;
};

describe('Android loopback network security', () => {
  it('registers the localhost-only config plugin in Expo', () => {
    const appConfig = JSON.parse(fileSystem.readFileSync(pathModule.join(__dirname, '../../../app.json'), 'utf8'));
    expect(appConfig.expo.plugins ?? []).toContain('./plugins/withLocalhostNetworkSecurity');
  });

  it('blocks unneeded external-storage permissions and declares no location access', () => {
    const appConfig = JSON.parse(fileSystem.readFileSync(pathModule.join(__dirname, '../../../app.json'), 'utf8'));
    const android = appConfig.expo.android ?? {};

    expect(android.blockedPermissions ?? []).toEqual(expect.arrayContaining([
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.VIBRATE',
    ]));
    expect(android.permissions ?? []).not.toEqual(expect.arrayContaining([
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_BACKGROUND_LOCATION',
    ]));
  });

  it('registers the MapLibre plugin and blocks the location permissions its manifest declares', () => {
    const appConfig = JSON.parse(fileSystem.readFileSync(pathModule.join(__dirname, '../../../app.json'), 'utf8'));
    expect(appConfig.expo.plugins ?? []).toContain('@maplibre/maplibre-react-native');
    expect(appConfig.expo.android?.blockedPermissions ?? []).toEqual(expect.arrayContaining([
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.ACCESS_BACKGROUND_LOCATION',
    ]));
  });

  it('keeps the app data, saved favourites included, out of Android backups', () => {
    const appConfig = JSON.parse(fileSystem.readFileSync(pathModule.join(__dirname, '../../../app.json'), 'utf8'));
    expect(appConfig.expo.android?.allowBackup).toBe(false);
  });

  it('allows cleartext only for localhost and blocks it by default', () => {
    const configPath = pathModule.join(__dirname, '../../../plugins/network_security_config.xml');
    const xml = fileSystem.existsSync(configPath) ? fileSystem.readFileSync(configPath, 'utf8') : '';
    const allowedDomains: string[] = [];
    const domainPattern = /<domain(?:\s[^>]*)?>(.*?)<\/domain>/g;
    let match: RegExpExecArray | null;
    while ((match = domainPattern.exec(xml)) !== null) {
      allowedDomains.push(match[1].trim());
    }

    expect(xml).toMatch(/<base-config[^>]*cleartextTrafficPermitted="false"/);
    expect(xml).toMatch(/<domain-config[^>]*cleartextTrafficPermitted="true"[\s\S]*?<domain includeSubdomains="false">localhost<\/domain>[\s\S]*?<\/domain-config>/);
    expect(allowedDomains).toEqual(['localhost']);
  });
});
