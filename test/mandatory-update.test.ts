import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseSemver, compareSemver, isOlderVersion } from '../src/lib/appVersion';
import { GET as getAppVersion } from '../src/app/api/app-version/route';

describe('Mandatory App Update & Version Gate Specification', () => {
  describe('Semantic Version Parsing & Comparison', () => {
    it('accurately parses semantic version strings into numeric tuple arrays', () => {
      assert.deepEqual(parseSemver('2.5'), [2, 5]);
      assert.deepEqual(parseSemver('1.0.0'), [1, 0, 0]);
      assert.deepEqual(parseSemver('v2.5.1'), [2, 5, 1]);
      assert.deepEqual(parseSemver(''), [0]);
    });

    it('correctly compares version precedence across major, minor, and patch numbers', () => {
      // Older versions
      assert.ok(compareSemver('1.0', '2.5') < 0);
      assert.ok(compareSemver('2.4', '2.5') < 0);
      assert.ok(compareSemver('2.4.9', '2.5.0') < 0);
      assert.ok(compareSemver('2.5', '2.5.1') < 0);

      // Equal versions
      assert.equal(compareSemver('2.5', '2.5'), 0);
      assert.equal(compareSemver('2.5.0', '2.5'), 0);
      assert.equal(compareSemver('v2.5', '2.5'), 0);

      // Newer versions
      assert.ok(compareSemver('2.6', '2.5') > 0);
      assert.ok(compareSemver('3.0', '2.5') > 0);
      assert.ok(compareSemver('2.5.1', '2.5') > 0);
    });
  });

  describe('isOlderVersion Build & Version Evaluation', () => {
    it('detects older Android versionCode builds (e.g. build 1 vs required build 2)', () => {
      // Build 1 (v1.0 release) vs Build 2 (v2.5 release)
      assert.equal(isOlderVersion('1.0', '1', '2.5', '2'), true);
      assert.equal(isOlderVersion('2.5', '1', '2.5', '2'), true);
    });

    it('accepts matching or newer Android versionCode builds', () => {
      // Build 2 meets requirement
      assert.equal(isOlderVersion('2.5', '2', '2.5', '2'), false);
      // Build 3 is ahead of requirement
      assert.equal(isOlderVersion('2.6', '3', '2.5', '2'), false);
    });

    it('falls back to semantic version comparison if build code is unparsed or identical', () => {
      assert.equal(isOlderVersion('1.0', undefined, '2.5', undefined), true);
      assert.equal(isOlderVersion('2.5', undefined, '2.5', undefined), false);
      assert.equal(isOlderVersion('2.6', undefined, '2.5', undefined), false);
    });
  });

  describe('/api/app-version API Route Contract', () => {
    it('serves authoritative version definition with mandatory=true and min required version/build', async () => {
      const response = await getAppVersion();
      assert.equal(response.status, 200);

      const data = await response.json();
      assert.equal(data.version, '2.9.15');
      assert.equal(data.minRequiredBuild, 21);
      assert.equal(data.minRequiredVersion, '2.9.15');
      assert.equal(data.mandatory, true);
      assert.ok(data.downloadUrl.includes('studyio.apk'));
      assert.ok(data.apkSize.includes('MB'));
      assert.equal(response.headers.get('Cache-Control'), 'no-cache, no-store, must-revalidate');

      // Ensure existing v2.9.10 (build 16) and older users are prompted while v2.9.11 (build 17) passes
      assert.equal(isOlderVersion('2.9.10', '16', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.9.9', '15', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.9.8', '14', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.9.7', '13', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.9.6', '12', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.9.5', '11', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.9.4', '10', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.9.3', '9', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.9.2', '8', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.9.1', '7', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.9', '6', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.8', '5', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.7', '4', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.6', '3', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.5', '2', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('1.0', '1', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.9.11', '17', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.9.12', '18', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.9.13', '19', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.9.14', '20', data.minRequiredVersion, data.minRequiredBuild), true);
      assert.equal(isOlderVersion('2.9.15', '21', data.minRequiredVersion, data.minRequiredBuild), false);
    });
  });
});
