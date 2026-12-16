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

test('parseAccountHierarchy: excludes devices that exist ONLY in ignored service sub-accounts (e.g. ftpadmin) while keeping operational & non-ftpadmin root devices', () => {
  const treeWithFtp = {
    account: 'admin',
    nickName: 'admin',
    trackers: [
      { imei: '200', name: 'BU089' },
      { imei: '500', name: 'DELETED-TO-FTPADMIN' },
      { imei: '600', name: 'ADMIN-DIRECT-ACTIVE' },
    ],
    users: [
      {
        account: 'ftpadmin',
        nickName: 'FTP Admin',
        trackers: [
          { imei: '200', name: 'BU089' },
          { imei: '500', name: 'DELETED-TO-FTPADMIN' },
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

  // IMEI 200 (di amman + ftpadmin) tetap aktif di bawah amman
  assert.equal(parsed.excludedImeis.has('200'), false);
  assert.deepEqual(parsed.ownerByImei.get('200').ownerAccounts, ['amman']);
  assert.equal(parsed.ownerByImei.get('200').primaryOwner, 'amman');

  // IMEI 500 (hanya di ftpadmin, tidak di sub-akun operasional lain = unit dihapus di MS06) wajib di-exclude penuh
  assert.equal(parsed.excludedImeis.has('500'), true);
  assert.equal(parsed.ownerByImei.has('500'), false);

  // IMEI 600 (langsung di admin & TIDAK di ftpadmin) tetap tampil di root-only group admin (Langsung)
  assert.equal(parsed.excludedImeis.has('600'), false);
  const rootOnly = parsed.groups.find((g) => g.account === 'admin');
  assert.equal(rootOnly.isRootOnly, true);
  assert.deepEqual(rootOnly.imeis, ['600']);
  assert.deepEqual(parsed.ownerByImei.get('600').ownerAccounts, ['admin']);
});

test('ProductionBridge: hides ftpadmin-only deleted devices and purges them immediately on forceFull sync', async () => {
  const { ProductionBridge } = require('../server/productionBridge');
  const { WorkflowDb } = require('../server/workflowDb');

  const db = new WorkflowDb(':memory:');
  let unitDeletedToFtpOnly = false;

  const mockClient = {
    async getTrackers() {
      return [
        { sn_imei_id: '200', tracker_name: 'ACTIVE-UNIT', tracker_type_name: 'MD600' },
        { sn_imei_id: '500', tracker_name: 'REMOVED-UNIT', tracker_type_name: 'MD600' },
      ];
    },
    async getSimpleUserTree() {
      return {
        account: 'admin',
        nickName: 'admin',
        trackers: [
          { imei: '200', name: 'ACTIVE-UNIT' },
          { imei: '500', name: 'REMOVED-UNIT' },
        ],
        users: [
          {
            account: 'ftpadmin',
            nickName: 'FTP Admin',
            trackers: [
              { imei: '200', name: 'ACTIVE-UNIT' },
              { imei: '500', name: 'REMOVED-UNIT' },
            ],
            users: [],
          },
          {
            account: 'amman',
            nickName: 'amman',
            trackers: unitDeletedToFtpOnly
              ? [{ imei: '200', name: 'ACTIVE-UNIT' }]
              : [
                  { imei: '200', name: 'ACTIVE-UNIT' },
                  { imei: '500', name: 'REMOVED-UNIT' },
                ],
            users: [],
          },
        ],
      };
    },
    async getLastLocations() {
      return [];
    },
    async getAllWebLastLocations() {
      return [
        {
          tracker: { imei: '200', name: 'ACTIVE-UNIT', sssid: 's200' },
          lastLoc: { online: true, trackerState: '0200', latitude: -8.98, longitude: 116.75, speed: 25 },
        },
        {
          tracker: { imei: '500', name: 'REMOVED-UNIT', sssid: 's500' },
          lastLoc: { online: true, trackerState: '0200', latitude: -8.99, longitude: 116.76, speed: 0 },
        },
      ];
    },
    async getHistoryAlarms({ imeis }) {
      const nowIso = new Date().toISOString().replace('T', ' ').slice(0, 19);
      return imeis.map((im) => ({
        meitrackeventid: 657,
        tracker_location: {
          id: Number(im) + 1000,
          sn_imei_id: im,
          tracker_name: im === '200' ? 'ACTIVE-UNIT' : 'REMOVED-UNIT',
          r_datetime: nowIso,
          gps_info: { l_datetime: nowIso, latitude: -8.98, longitude: 116.75, speed: 30, gps_valid: true },
        },
      }));
    },
    async getValidatedAlarmsFromReport() {
      return [];
    },
  };

  try {
    const bridge = new ProductionBridge(mockClient, db);
    await bridge.syncNow();
    assert.deepEqual(
      bridge.devices.map((d) => d.imei).sort(),
      ['200', '500']
    );
    assert.equal(bridge.recentAlarms.length, 2);

    // Simulasikan unit 500 dihapus di MS06 -> pindah hanya ke ftpadmin
    unitDeletedToFtpOnly = true;
    await bridge.syncNow({ forceFull: true });

    assert.deepEqual(
      bridge.devices.map((d) => d.imei),
      ['200'],
      'deleted unit in ftpadmin-only must be completely hidden from devices'
    );
    assert.equal(bridge.trackerMap.has('500'), false);
    assert.deepEqual(
      bridge.recentAlarms.map((a) => a.imei),
      ['200'],
      'alarms of ftpadmin-only deleted unit must be purged immediately'
    );
  } finally {
    db.close();
  }
});
