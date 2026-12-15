'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAccountHierarchy } = require('../server/ms06Client');
const { buildAlarmsCsv, buildReportSummary } = require('../server/reportsEngine');

test('parseAccountHierarchy: parses nested hierarchy, deduplicates IMEIs, supports multi-owner, and isolates root-only units', () => {
  const sampleTree = {
    account: 'admin',
    nickName: 'admin',
    trackers: [
      { imei: '100', name: 'SNC-05' },
      { imei: '200', name: 'BU089' },
      { imei: '300', name: 'BU141' },
      { imei: '400', name: 'PTFI-001' },
      { imei: '500', name: 'ADMIN-ONLY-01' },
    ],
    users: [
      { account: 'empty_user', nickName: 'Empty', trackers: [], users: [] },
      {
        account: 'amman',
        nickName: 'amman',
        trackers: [
          { imei: '200', name: 'BU089' },
          { imei: '300', name: 'BU141' },
        ],
        users: [],
      },
      {
        account: 'freeport',
        nickName: 'freeport',
        trackers: [{ imei: '400', name: 'PTFI-001' }],
        users: [],
      },
      {
        account: 'satnetcom',
        nickName: 'satnetcom',
        trackers: [
          { imei: '100', name: 'SNC-05' },
          { imei: '200', name: 'BU089' },
          { imei: '300', name: 'BU141' },
          // Duplicate IMEIs just like real production response
          { imei: '100', name: 'SNC-05' },
          { imei: '200', name: 'BU089' },
        ],
        users: [
          {
            account: 'sncga',
            nickName: 'SNC GA',
            trackers: [
              { imei: '100', name: 'SNC-05' },
              { imei: '200', name: 'BU089' },
            ],
            users: [],
          },
        ],
      },
    ],
  };

  const parsed = parseAccountHierarchy(sampleTree);
  assert.equal(parsed.rootAccount, 'admin');

  // Empty user excluded; 4 sub-account groups + 1 root-only group
  const groupAccounts = parsed.groups.map((g) => g.account);
  assert.deepEqual(groupAccounts, ['amman', 'freeport', 'satnetcom', 'sncga', 'admin']);

  // Deduplication in satnetcom
  const satnet = parsed.groups.find((g) => g.account === 'satnetcom');
  assert.deepEqual(satnet.imeis.sort(), ['100', '200', '300']);

  // Nested sub-account displayLabel & depth
  const sncga = parsed.groups.find((g) => g.account === 'sncga');
  assert.equal(sncga.depth, 2);
  assert.equal(sncga.parentAccount, 'satnetcom');
  assert.equal(sncga.displayLabel, 'SNC GA (sncga)');

  // Root-only group contains only IMEI 500
  const rootOnly = parsed.groups.find((g) => g.account === 'admin');
  assert.equal(rootOnly.isRootOnly, true);
  assert.deepEqual(rootOnly.imeis, ['500']);

  // Multi-owner IMEI 200 belongs to amman, satnetcom, and sncga
  assert.deepEqual(parsed.ownerByImei.get('200').ownerAccounts, ['amman', 'satnetcom', 'sncga']);
  assert.equal(parsed.ownerByImei.get('400').primaryOwner, 'freeport');
  assert.deepEqual(parsed.ownerByImei.get('500').ownerAccounts, ['admin']);
});

test('parseAccountHierarchy: leaf sub-account without child devices returns empty groups list', () => {
  const leafTree = {
    account: 'freeport',
    nickName: 'freeport',
    trackers: [{ imei: '400', name: 'PTFI-001' }],
    users: [{ account: 'DispatchFreeport', nickName: 'dispatch_freeport', trackers: [], users: [] }],
  };

  const parsed = parseAccountHierarchy(leafTree);
  assert.equal(parsed.groups.length, 0);
  assert.deepEqual(parsed.ownerByImei.get('400').ownerAccounts, ['freeport']);
});

test('reportsEngine: preserves owner metadata in byDevice and includes Akun Pemilik column in CSV', () => {
  const devices = [
    {
      imei: '400',
      trackerName: 'PTFI-001',
      trackerType: 'MD600',
      ownerAccounts: ['freeport'],
      primaryOwner: 'freeport',
      online: true,
    },
  ];
  const alarms = [
    {
      alarmKey: '400:1:657',
      imei: '400',
      trackerName: 'PTFI-001',
      ownerAccounts: ['freeport'],
      primaryOwner: 'freeport',
      eventCode: 657,
      eventName: 'FATIGUE_DRIVING',
      category: 'DMS',
      severity: 'critical',
      status: 'open',
      validation: null,
      occurredAt: '2026-12-12T03:00:00.000Z',
      receivedAt: '2026-12-12T03:00:01.000Z',
      speedKmh: 42,
      latitude: -1.24,
      longitude: 116.87,
      notes: '',
      media: null,
    },
  ];

  const summary = buildReportSummary(alarms, devices, { from: '2026-12-12T00:00:00.000Z', to: '2026-12-12T23:59:59.000Z' });
  assert.equal(summary.byDevice[0].primaryOwner, 'freeport');
  assert.deepEqual(summary.byDevice[0].ownerAccounts, ['freeport']);

  const csv = buildAlarmsCsv(alarms);
  const [header, row] = csv.split('\n');
  assert.ok(header.includes('Akun Pemilik'));
  assert.ok(row.includes('freeport'));
});

test('parseAccountHierarchy: hides ignored service sub-accounts (e.g. ftpadmin) from groups & owner badges without hiding devices', () => {
  const treeWithFtp = {
    account: 'admin',
    nickName: 'admin',
    trackers: [
      { imei: '200', name: 'BU089' },
      { imei: '500', name: 'ADMIN-ONLY-01' },
    ],
    users: [
      {
        account: 'ftpadmin',
        nickName: 'FTP Admin',
        trackers: [
          { imei: '200', name: 'BU089' },
          { imei: '500', name: 'ADMIN-ONLY-01' },
        ],
        users: [],
      },
      {
        account: 'amman',
        nickName: 'amman',
        trackers: [{ imei: '200', name: 'BU089' }],
        users: [],
      },
    ],
  };

  const parsed = parseAccountHierarchy(treeWithFtp, { ignoredAccounts: ['FTPADMIN'] });
  const groupAccounts = parsed.groups.map((g) => g.account);
  assert.deepEqual(groupAccounts, ['amman', 'admin']);
  assert.ok(!groupAccounts.includes('ftpadmin'), 'ftpadmin must not appear in owner groups');

  // IMEI 200 tetap milik amman (bukan ftpadmin meskipun ftpadmin muncul lebih dulu)
  assert.deepEqual(parsed.ownerByImei.get('200').ownerAccounts, ['amman']);
  assert.equal(parsed.ownerByImei.get('200').primaryOwner, 'amman');

  // IMEI 500 (yang hanya di-share ke ftpadmin + root) tetap masuk root-only group admin (Langsung)
  const rootOnly = parsed.groups.find((g) => g.account === 'admin');
  assert.equal(rootOnly.isRootOnly, true);
  assert.deepEqual(rootOnly.imeis, ['500']);
  assert.deepEqual(parsed.ownerByImei.get('500').ownerAccounts, ['admin']);
  assert.equal(parsed.ownerByImei.get('500').primaryOwner, 'admin');
});
