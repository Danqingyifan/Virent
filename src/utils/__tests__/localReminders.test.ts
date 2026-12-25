import { describe, expect, it } from 'vitest';
import {
  buildReminderScheduleItems,
  DEFAULT_LOCAL_REMINDER_CONFIG,
} from '@/utils/localReminders';
import type {
  AssetRecord,
  ItemDictionaryRecord,
  RentalOrderRecord,
} from '@/types/domain';

const DAY = 86400;

function makeDict(canonicalId: string, cnName: string, enName: string): ItemDictionaryRecord {
  return {
    canonicalId,
    marketHashName: enName,
    cnName,
    weaponType: 'RIFLE',
    exterior: 'MW',
    buffGoodsId: null,
    uuypTemplateId: null,
    c5ItemId: null,
    ecoItemId: null,
    iconUrl: null,
    updatedAt: 1700000000,
  };
}

function makeAsset(overrides: Partial<AssetRecord> & { id: string; canonicalId: string }): AssetRecord {
  return {
    fingerprintHash: null,
    paintWearRaw: null,
    paintWear: null,
    paintSeed: null,
    phaseTag: null,
    stickersJson: null,
    currentSteamAssetId: null,
    status: 'IN_INVENTORY',
    costSource: 'MANUAL',
    purchasePlatform: 'BUFF',
    purchaseOrderId: null,
    purchaseTime: 1700000000,
    purchaseCostCents: 100000,
    targetDailyRentCents: null,
    cooldownUntil: null,
    settledType: null,
    settledTime: null,
    settledNetCents: null,
    notes: null,
    createdAt: 1700000000,
    updatedAt: 1700000000,
    ...overrides,
  };
}

function makeRental(
  overrides: Partial<RentalOrderRecord> & { id: string; assetId: string; expectedEndTime: number },
): RentalOrderRecord {
  return {
    platform: 'UUYP',
    externalLeaseId: overrides.id,
    canonicalId: 'ak-vulcan',
    matchConfidence: 'EXACT',
    status: 'ACTIVE',
    leaseDays: 7,
    dailyRentCents: 500,
    grossRentCents: 3500,
    platformFeeCents: 700,
    netRentCents: 2800,
    depositCents: 100000,
    compensationCents: 0,
    startTime: overrides.expectedEndTime - 7 * DAY,
    actualReturnTime: null,
    cooldownEndTime: null,
    rawPayloadJson: null,
    createdAt: 1700000000,
    updatedAt: 1700000000,
    ...overrides,
  };
}

describe('buildReminderScheduleItems', () => {
  const nowSec = Math.floor(new Date(2026, 11, 20, 8, 0, 0).getTime() / 1000);
  const dict = {
    'ak-vulcan': makeDict('ak-vulcan', 'AK-47 | 火神', 'AK-47 | Vulcan (Minimal Wear)'),
  };

  it('returns empty array when reminders are disabled', () => {
    const res = buildReminderScheduleItems({
      assets: [makeAsset({ id: 'a1', canonicalId: 'ak-vulcan', status: 'RENTING' })],
      rentalsByAsset: {
        a1: [makeRental({ id: 'r1', assetId: 'a1', expectedEndTime: nowSec + 2 * DAY })],
      },
      dictionaryMap: dict,
      language: 'zh-CN',
      config: DEFAULT_LOCAL_REMINDER_CONFIG,
      nowSec,
    });
    expect(res).toEqual([]);
  });

  it('schedules rental expiry and cooldown unlock within 30 days and skips settled or out-of-window items', () => {
    const res = buildReminderScheduleItems({
      assets: [
        makeAsset({ id: 'a-rent', canonicalId: 'ak-vulcan', status: 'RENTING' }),
        makeAsset({
          id: 'a-cd',
          canonicalId: 'ak-vulcan',
          status: 'COOLDOWN',
          cooldownUntil: nowSec + 3 * DAY,
        }),
        makeAsset({
          id: 'a-far',
          canonicalId: 'ak-vulcan',
          status: 'COOLDOWN',
          cooldownUntil: nowSec + 35 * DAY,
        }),
        makeAsset({
          id: 'a-settled',
          canonicalId: 'ak-vulcan',
          status: 'SETTLED',
          settledType: 'SOLD',
        }),
      ],
      rentalsByAsset: {
        'a-rent': [
          makeRental({ id: 'r1', assetId: 'a-rent', expectedEndTime: nowSec + 2 * DAY }),
        ],
      },
      dictionaryMap: dict,
      language: 'zh-CN',
      config: { enabled: true, reminderHour: 10, notifyDaysBefore: 1 },
      nowSec,
    });

    expect(res).toHaveLength(2);
    expect(res[0].kind).toBe('RENTAL_EXPIRING');
    expect(res[0].title).toContain('明日到期');
    const triggerDt = new Date(res[0].triggerSec * 1000);
    expect(triggerDt.getHours()).toBe(10);
    expect(res[1].kind).toBe('COOLDOWN_READY');
    expect(res[1].assetId).toBe('a-cd');
  });

  it('clamps past-hour same-day rental triggers to at least 5 minutes from now', () => {
    const lateNowSec = Math.floor(new Date(2026, 11, 20, 18, 0, 0).getTime() / 1000);
    const dueSoon = lateNowSec + 2 * 3600;
    const res = buildReminderScheduleItems({
      assets: [makeAsset({ id: 'a-soon', canonicalId: 'ak-vulcan', status: 'RENTING' })],
      rentalsByAsset: {
        'a-soon': [makeRental({ id: 'r-soon', assetId: 'a-soon', expectedEndTime: dueSoon })],
      },
      dictionaryMap: dict,
      language: 'en',
      config: { enabled: true, reminderHour: 9, notifyDaysBefore: 0 },
      nowSec: lateNowSec,
    });

    expect(res).toHaveLength(1);
    expect(res[0].triggerSec).toBeGreaterThanOrEqual(lateNowSec + 300);
    expect(res[0].title).toBe('Rental due today');
  });

  it('caps scheduled reminders at 20 items sorted chronologically', () => {
    const manyAssets = Array.from({ length: 25 }, (_, i) =>
      makeAsset({
        id: `a-${i}`,
        canonicalId: 'ak-vulcan',
        status: 'COOLDOWN',
        cooldownUntil: nowSec + (25 - i) * DAY,
      }),
    );

    const res = buildReminderScheduleItems({
      assets: manyAssets,
      rentalsByAsset: {},
      dictionaryMap: dict,
      language: 'zh-CN',
      config: { enabled: true, reminderHour: 10, notifyDaysBefore: 0 },
      nowSec,
    });

    expect(res).toHaveLength(20);
    expect(res[0].triggerSec).toBeLessThanOrEqual(res[19].triggerSec);
    expect(res[0].assetId).toBe('a-24');
  });
});
