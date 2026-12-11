/**
 * CacheKeys — Centralized, human-readable, multi-tenant Redis key patterns.
 *
 * Pattern: {configured-prefix}:{env}:{accountId}:{entity}:{id}
 * Example:  cmms:production:acc123:asset:asset456
 *
 * Keys are environment-isolated, tenant-isolated, and human-readable for easy
 * debugging via redis-cli.
 */

import { redisKey } from './redisKeys';

export const CacheKeys = {
  /* ─────────── MASTERS ─────────── */
  asset:              (accountId: string, id: string) => redisKey(accountId, 'asset', id),
  assetList:          (accountId: string)             => redisKey(accountId, 'asset', 'list'),
  assetListQuery:     (accountId: string, queryHash: string) => redisKey(accountId, 'asset', 'list', 'query', queryHash),

  location:           (accountId: string, id: string) => redisKey(accountId, 'location', id),
  locationList:       (accountId: string)             => redisKey(accountId, 'location', 'list'),

  user:               (accountId: string, id: string) => redisKey(accountId, 'user', id),
  userList:           (accountId: string)             => redisKey(accountId, 'user', 'list'),

  role:               (accountId: string)             => redisKey(accountId, 'role', 'list'),

  part:               (accountId: string, id: string) => redisKey(accountId, 'part', id),
  partList:           (accountId: string)             => redisKey(accountId, 'part', 'list'),

  equipment:          (accountId: string, id: string) => redisKey(accountId, 'equipment', id),
  equipmentList:      (accountId: string)             => redisKey(accountId, 'equipment', 'list'),

  sops:               (accountId: string, id: string) => redisKey(accountId, 'sops', id),
  sopsList:           (accountId: string)             => redisKey(accountId, 'sops', 'list'),

  formCategory:       (accountId: string)             => redisKey(accountId, 'formCategory', 'list'),
  inspection:         (accountId: string)             => redisKey(accountId, 'inspection', 'list'),
  observation:        (accountId: string)             => redisKey(accountId, 'observation', 'list'),
  troubleshootGuide:  (accountId: string)             => redisKey(accountId, 'troubleshootGuide', 'list'),
  floorMap:           (accountId: string)             => redisKey(accountId, 'floorMap', 'list'),
  schedule:           (accountId: string)             => redisKey(accountId, 'schedule', 'list'),

  /* ─────────── WORK ─────────── */
  workOrder:          (accountId: string, id: string) => redisKey(accountId, 'workOrder', id),
  workOrderList:      (accountId: string)             => redisKey(accountId, 'workOrder', 'list'),
  workOrderDashboard: (accountId: string)             => redisKey(accountId, 'workOrder', 'dashboard'),

  workRequest:        (accountId: string, id: string) => redisKey(accountId, 'workRequest', id),
  workRequestList:    (accountId: string)             => redisKey(accountId, 'workRequest', 'list'),

  workTemplate:       (accountId: string, id: string) => redisKey(accountId, 'workTemplate', id),
  workTemplateList:   (accountId: string)             => redisKey(accountId, 'workTemplate', 'list'),

  procedure:          (accountId: string, id: string) => redisKey(accountId, 'procedure', id),
  procedureList:      (accountId: string)             => redisKey(accountId, 'procedure', 'list'),

  instruction:        (accountId: string, id: string) => redisKey(accountId, 'instruction', id),
  instructionList:    (accountId: string)             => redisKey(accountId, 'instruction', 'list'),

  /* ─────────── MAPPINGS ─────────── */
  userAssetMapping:   (userId: string)               => redisKey(userId, 'mapping', 'asset'),
  userLocationMapping:(userId: string)               => redisKey(userId, 'mapping', 'location'),

  /* ─────────── REPORTS ─────────── */
  report:             (accountId: string, assetId: string) => redisKey(accountId, 'report', assetId),
  reportList:         (accountId: string)             => redisKey(accountId, 'report', 'list'),

  /* ─────────── NOTIFICATIONS ─────────── */
  notificationList:   (userId: string)               => redisKey(userId, 'notification', 'list'),

  /* ─────────── SETTINGS ─────────── */
  settings:           (accountId: string)             => redisKey(accountId, 'settings'),

  /* ─────────── SECURITY (deployment and environment scoped) ─────────── */
  jwtBlacklist:       (jti: string)                   => redisKey('blacklist', jti),
  otp:                (email: string)                 => redisKey('otp', email),
  passwordReset:      (email: string)                 => redisKey('reset', email),
} as const;

/** TTL constants (in seconds) for each cache category */
export const CacheTTL = {
  ASSET_DETAIL:        15 * 60,   // 15 min
  ASSET_LIST:           5 * 60,   //  5 min
  LOCATION_DETAIL:     15 * 60,   // 15 min
  LOCATION_LIST:        5 * 60,   //  5 min
  USER_DETAIL:         30 * 60,   // 30 min
  USER_LIST:           10 * 60,   // 10 min
  ROLE_LIST:           60 * 60,   //  1 hr
  PART_LIST:           30 * 60,   // 30 min
  WORK_ORDER_DETAIL:    2 * 60,   //  2 min
  WORK_ORDER_LIST:      2 * 60,   //  2 min
  WORK_ORDER_DASHBOARD: 60,       //  1 min
  WORK_REQUEST_LIST:    5 * 60,   //  5 min
  WORK_TEMPLATE:       30 * 60,   // 30 min
  PROCEDURE:           15 * 60,   // 15 min
  INSTRUCTION:         15 * 60,   // 15 min
  SCHEDULE_LIST:       10 * 60,   // 10 min
  EQUIPMENT_LIST:      30 * 60,   // 30 min
  SOPS_LIST:           30 * 60,   // 30 min
  MISC_LIST:           15 * 60,   // 15 min
  REPORT:              10 * 60,   // 10 min
  NOTIFICATION:              30,  // 30 sec
  SETTINGS:        24 * 60 * 60,  // 24 hr
  OTP:                  5 * 60,   //  5 min
  PASSWORD_RESET:      15 * 60,   // 15 min
  USER_ASSET_MAPPING:   5 * 60,   //  5 min
  USER_LOCATION_MAPPING:5 * 60,   //  5 min
} as const;
