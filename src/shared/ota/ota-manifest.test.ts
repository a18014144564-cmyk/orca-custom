import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { parseCustomBuildTag } from '../custom-build-info'
import {
  evaluateOtaBootGuard,
  evaluateOtaManifest,
  parseOtaManifest,
  validateOtaBundleUrl
} from './ota-manifest'
import { extractTarEntries, extractTarGzToDirectory, packTarEntries } from './ota-tar-archive'

describe('parseCustomBuildTag with OTA sub-tags', () => {
  it('parses base tags and dotted/ota sub-tags', () => {
    expect(parseCustomBuildTag('b75-1225-2300-abcdef1')).toMatchObject({
      baseBuildNumber: 75,
      otaSeq: 0,
      shortTag: 'b75',
      stamp: '12/25 23:00',
      commit: 'abcdef1'
    })
    expect(parseCustomBuildTag('b75.2-1225-2330-1234567')).toMatchObject({
      baseBuildNumber: 75,
      otaSeq: 2,
      shortTag: 'b75.2',
      stamp: '12/25 23:30',
      commit: '1234567'
    })
    expect(parseCustomBuildTag('b75-ota3-1225-2345-deadbee')).toMatchObject({
      baseBuildNumber: 75,
      otaSeq: 3,
      shortTag: 'b75.3'
    })
  })
})

describe('ota-manifest validation and decisions', () => {
  const validSha = 'a'.repeat(64)

  it('only accepts trusted R2 OTA HTTPS URLs', () => {
    expect(validateOtaBundleUrl('https://orca-dl.paiban.pw/ota/bundles/b75.1/app.tar.gz')).toBe(
      'https://orca-dl.paiban.pw/ota/bundles/b75.1/app.tar.gz'
    )
    expect(validateOtaBundleUrl('https://evil.example.com/ota/app.tar.gz')).toBeNull()
    expect(validateOtaBundleUrl('http://orca-dl.paiban.pw/ota/app.tar.gz')).toBeNull()
    expect(validateOtaBundleUrl('https://orca-dl.paiban.pw/ota/../latest/app.exe')).toBeNull()
  })

  it('evaluates ota-available, up-to-date, and base-upgrade-available safely', () => {
    const manifest = parseOtaManifest({
      schemaVersion: 1,
      platform: 'desktop',
      baseAppVersion: '1.4.322',
      baseBuildNumber: 75,
      otaSeq: 2,
      buildTag: 'b75.2-1225-2345-1234567',
      shortTag: 'b75.2',
      commit: '1234567',
      publishedAt: '2026-12-25T15:45:00Z',
      bundleUrl: 'https://orca-dl.paiban.pw/ota/bundles/b75.2/desktop.tar.gz',
      sha256: validSha,
      sizeBytes: 1024
    })
    expect(manifest).not.toBeNull()
    expect(
      evaluateOtaManifest(manifest, {
        baseAppVersion: '1.4.322',
        baseBuildNumber: 75,
        activeOtaSeq: 1
      })
    ).toEqual({ kind: 'ota-available', manifest })

    expect(
      evaluateOtaManifest(manifest, {
        baseAppVersion: '1.4.322',
        baseBuildNumber: 75,
        activeOtaSeq: 2
      })
    ).toEqual({ kind: 'up-to-date' })

    expect(
      evaluateOtaManifest(manifest, {
        baseAppVersion: '1.4.322',
        baseBuildNumber: 74,
        activeOtaSeq: 0
      })
    ).toEqual({ kind: 'base-upgrade-available', shortTag: 'b75', baseBuildNumber: 75 })

    expect(
      evaluateOtaManifest(manifest, {
        baseAppVersion: '1.4.322',
        baseBuildNumber: 76,
        activeOtaSeq: 0
      })
    ).toEqual({ kind: 'up-to-date' })
  })

  it('enforces 2-strike rollback guard and base mismatch cleanup', () => {
    expect(
      evaluateOtaBootGuard(
        { baseBuildNumber: 75, otaSeq: 1, buildTag: 'b75.1', shortTag: 'b75.1', bootAttempts: 0 },
        75
      )
    ).toEqual({ action: 'load', nextAttempts: 1 })
    expect(
      evaluateOtaBootGuard(
        { baseBuildNumber: 75, otaSeq: 1, buildTag: 'b75.1', shortTag: 'b75.1', bootAttempts: 1 },
        75
      )
    ).toEqual({ action: 'load', nextAttempts: 2 })
    expect(
      evaluateOtaBootGuard(
        { baseBuildNumber: 75, otaSeq: 1, buildTag: 'b75.1', shortTag: 'b75.1', bootAttempts: 2 },
        75
      )
    ).toEqual({ action: 'rollback', reason: 'max_boot_attempts' })
    expect(
      evaluateOtaBootGuard(
        { baseBuildNumber: 74, otaSeq: 1, buildTag: 'b74.1', shortTag: 'b74.1', bootAttempts: 0 },
        75
      )
    ).toEqual({ action: 'rollback', reason: 'base_mismatch' })
  })
})

describe('ota-tar-archive', () => {
  it('round-trips nested files and >100-char paths with PAX headers', () => {
    const longPath =
      'out/renderer/assets/very-long-nested-directory-segment/another-very-long-segment-name/deep-chunk-with-hash-1234567890abcdef.js'
    const tar = packTarEntries([
      { path: 'out/main/main-runtime.js', data: Buffer.from('console.log(1)\n') },
      { path: longPath, data: Buffer.from('export const ok = true\n') }
    ])
    const extracted = extractTarEntries(tar)
    expect(extracted.map((e) => e.path)).toEqual(['out/main/main-runtime.js', longPath])

    const dir = mkdtempSync(join(tmpdir(), 'orca-ota-test-'))
    try {
      const files = extractTarGzToDirectory(gzipSync(tar), dir)
      expect(files).toContain(longPath)
      expect(readFileSync(join(dir, longPath), 'utf8')).toBe('export const ok = true\n')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rejects path traversal entries', () => {
    expect(() => packTarEntries([{ path: '../evil.js', data: Buffer.from('bad') }])).toThrow(
      /Unsafe archive path/
    )
  })
})
