// Header discrimination only. Recognizing the production class is NOT
// activation, authorization, or proof of data provenance. Whether a build may
// construct a production session is a release decision; see release-profile.mjs.
export const HISTORICAL_LEDGER_VERSION = 2;

// Each kind lists its formats as [format, synthetic versions, production version].
// Full-snapshot v1 and lean ledger v1 each have a manifest and a backup format.
const contracts = new Map([
  ['ledger', [['finance-tracker-canonical-ledger', [1, HISTORICAL_LEDGER_VERSION], 3]]],
  ['manifest', [['finance-tracker-full-snapshot-manifest', [1], 2], ['finance-tracker-lean-ledger-manifest', [1], 1]]],
  ['backup', [['finance-tracker-full-snapshot-backup', [1], 2], ['finance-tracker-lean-ledger-backup', [1], 1]]]
]);

export function persistenceDataClass(kind, value) {
  const contract = contracts.get(kind)?.find(([format]) => value?.format === format);
  if (!contract || !value || typeof value !== 'object' || Array.isArray(value)) return null;
  const [, syntheticVersions, productionVersion] = contract;
  if (!Object.hasOwn(value, 'format') || !Object.hasOwn(value, 'version')) return null;
  if (syntheticVersions.includes(value.version) &&
      !('dataClass' in value) && Object.hasOwn(value, 'syntheticOnly') && value.syntheticOnly === true) return 'synthetic';
  if (value.version === productionVersion &&
      !('syntheticOnly' in value) && Object.hasOwn(value, 'dataClass') && value.dataClass === 'production') return 'production';
  return null;
}
