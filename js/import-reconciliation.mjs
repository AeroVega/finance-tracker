export const CURRENCY_EXPONENTS = Object.freeze({ USD: 2, CAD: 2, EUR: 2, GBP: 2, JPY: 0, KRW: 0, KWD: 3, BHD: 3 });

export function parseMoney(value, currency) {
  if (typeof value !== "string" || !/^-?\d+(?:\.\d+)?$/.test(value.trim())) {
    throw new TypeError("invalid-money");
  }
  const text = value.trim();
  const exponent = CURRENCY_EXPONENTS[currency];
  if (Number.isInteger(exponent)) {
    const negative = text.startsWith("-");
    const unsigned = negative ? text.slice(1) : text;
    const [whole, fraction = ""] = unsigned.split(".");
    if (fraction.length > exponent && /[^0]/.test(fraction.slice(exponent))) throw new TypeError("unsupported-money-precision");
    const exactMinor = BigInt(whole) * (10n ** BigInt(exponent)) + BigInt((fraction + "0".repeat(exponent)).slice(0, exponent) || "0");
    const minor = Number(exactMinor);
    if (exactMinor > BigInt(Number.MAX_SAFE_INTEGER)) {
      // Preserve the exact source decimal rather than rounding through Number.
      // Adapters should retain the original source text in sourceFields as well.
      return { amountMinor: null, amountDecimal: text, currency };
    }
    return { amountMinor: minor === 0 ? 0 : (negative ? -minor : minor), amountDecimal: null, currency };
  }
  return { amountMinor: null, amountDecimal: text, currency };
}

export function recognizeFormat(sourceFormat) {
  return new Set(["wells-fargo-csv-v1", "sofi-csv-v1", "fidelity-accounts-history-csv-v1"]).has(sourceFormat);
}

export function isCalendarDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// SoFi has used a dash and a bullet as separators before the same numeric
// account reference. Keep all other text and digits significant. This key
// can only suggest explicit review; it never changes stored source text.
function sofiTransferDescriptionKey(description) {
  if (typeof description !== "string") return null;
  const match = /^(to|from) (checking|savings)\s*[-\u2010\u2011\u2013\u2014\u2022\u00b7\u25cf]\s*(\d+)$/i.exec(description.trim());
  return match ? match[1].toLowerCase() + " " + match[2].toLowerCase() + " " + match[3] : null;
}

export function sameDuplicateDescription(a, b) {
  const left = a.normalizedDescription ?? a.sourceDescription;
  const right = b.normalizedDescription ?? b.sourceDescription;
  if (left === right) return true;
  if (a.institutionId !== "sofi" || b.institutionId !== "sofi") return false;
  const key = sofiTransferDescriptionKey(left);
  return key !== null && key === sofiTransferDescriptionKey(right);
}

export function sameComposite(a, b) {
  return a.institutionId === b.institutionId &&
    a.accountId === b.accountId &&
    a.currency === b.currency &&
    a.effectiveDate === b.effectiveDate &&
    (a.normalizedDescription ?? a.sourceDescription ?? "") === (b.normalizedDescription ?? b.sourceDescription ?? "") &&
    (a.sourceAction ?? "") === (b.sourceAction ?? "") &&
    sameMoney(a, b);
}


export function exactSignedDecimal(activity) {
  if (Number.isSafeInteger(activity.amountMinor)) {
    const exponent = CURRENCY_EXPONENTS[activity.currency];
    if (!Number.isInteger(exponent)) return null;
    const negative = activity.amountMinor < 0;
    const absolute = BigInt(Math.abs(activity.amountMinor)).toString().padStart(exponent + 1, "0");
    const whole = exponent > 0 ? absolute.slice(0, -exponent) : absolute;
    const fraction = exponent > 0 ? absolute.slice(-exponent) : "";
    return (negative ? "-" : "") + whole + (fraction ? "." + fraction : "");
  }
  if (typeof activity.amountDecimal === "string" && /^-?\d+(?:\.\d+)?$/.test(activity.amountDecimal)) {
    return activity.amountDecimal;
  }
  return null;
}

function sameMoney(a, b) {
  if (a.amountMinor === b.amountMinor && (a.amountDecimal ?? null) === (b.amountDecimal ?? null)) return true;
  if (Number.isSafeInteger(a.amountMinor) && Number.isSafeInteger(b.amountMinor)) return false;
  const left = exactSignedDecimal(a), right = exactSignedDecimal(b);
  if (left === null || right === null) return false;
  // Corrections retain entered decimal text while adapters can normalize its
  // scale. Compare exact values without rewriting either source representation.
  return decimalParts(left).negative === decimalParts(right).negative &&
    compareAbsoluteDecimals(left, right) === 0;
}

function decimalParts(value) {
  if (typeof value !== "string" || !/^-?\d+(?:\.\d+)?$/.test(value)) return null;
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [whole, fraction = ""] = unsigned.split(".");
  const digits = (whole + fraction).replace(/^0+(?=\d)/, "");
  return { negative: negative && /[1-9]/.test(digits), digits: BigInt(digits || "0"), scale: fraction.length };
}

/** Compares two exact decimals by size, ignoring sign: -1, 0 or 1, or null when either is not a decimal. */
export function compareAbsoluteDecimals(a, b) {
  const left = decimalParts(a);
  const right = decimalParts(b);
  if (!left || !right) return null;
  const scale = Math.max(left.scale, right.scale);
  const l = left.digits * (10n ** BigInt(scale - left.scale));
  const r = right.digits * (10n ** BigInt(scale - right.scale));
  return l < r ? -1 : l > r ? 1 : 0;
}

function hasOppositeSigns(a, b) {
  const left = decimalParts(a);
  const right = decimalParts(b);
  return Boolean(left && right && left.digits !== 0n && right.digits !== 0n && left.negative !== right.negative);
}

function validReversalAmount(original, reversal) {
  if (!original || !reversal || original.currency !== reversal.currency) return false;
  const originalValue = exactSignedDecimal(original);
  const reversalValue = exactSignedDecimal(reversal);
  if (originalValue === null || reversalValue === null) return false;
  return hasOppositeSigns(originalValue, reversalValue) &&
    compareAbsoluteDecimals(reversalValue, originalValue) !== null &&
    compareAbsoluteDecimals(reversalValue, originalValue) <= 0;
}

function isPendingPostedTransition(oldRow, newRow) {
  return oldRow.lifecycleStatus === "pending" && newRow.lifecycleStatus === "posted" &&
    oldRow.accountId === newRow.accountId && oldRow.currency === newRow.currency &&
    oldRow.amountMinor === newRow.amountMinor &&
    (oldRow.amountDecimal ?? null) === (newRow.amountDecimal ?? null);
}

export function reconcileImport({
  institutionId, accountId, sourceFormat, fileFingerprint, rows,
  existingActivities = [], existingObservations = [], existingCompositeEvidence = [], completedRuns = [], manualPostingActivityIds = [],
  idFactory = () => globalThis.crypto.randomUUID(),
}) {
  if (!accountId) throw new TypeError("explicit-account-mapping-required");
  if (!recognizeFormat(sourceFormat)) throw new TypeError("unsupported-source-format");
  if (!Array.isArray(rows)) throw new TypeError("rows-must-be-array");
  const manualPosting = new Set(manualPostingActivityIds);

  const prior = completedRuns.find((run) => run.status === "processed" &&
    run.accountId === accountId && run.institutionId === institutionId &&
    run.sourceFormat === sourceFormat && run.fileFingerprint === fileFingerprint);
  if (prior) {
    return {
      status: "no-op", noOpOfImportRunId: prior.importRunId,
      activities: [], observations: [], events: [],
      counts: { rowsSeen: 0, rowsRecognized: 0, created: 0, matched: 0, review: 0, rejected: 0, ignored: 0 },
      coverageStart: null, coverageEnd: null,
    };
  }

  const activities = [];
  const observations = [];
  const events = [];
  const counts = { rowsSeen: rows.length, rowsRecognized: 0, created: 0, matched: 0, review: 0, rejected: 0, ignored: 0 };
  let coverageStart = null, coverageEnd = null;
  // Repeated provider IDs with contradictory monetary identity in one input file
  // are not resolved by row order. Keep every conflicting occurrence for review.
  const sourceIdRows = new Map();
  for (let index = 0; index < rows.length; index++) {
    const candidate = rows[index];
    if (!candidate || typeof candidate.sourceRecordId !== "string" || !candidate.sourceRecordId) continue;
    const signature = JSON.stringify([
      candidate.currency ?? null,
      candidate.amountMinor ?? null,
      candidate.amountDecimal ?? null,
      candidate.lifecycleStatus === 'posted' ? [candidate.effectiveDate, candidate.postedDate ?? null, candidate.settlementDate ?? null] : null,
    ]);
    if (!sourceIdRows.has(candidate.sourceRecordId)) sourceIdRows.set(candidate.sourceRecordId, new Map());
    const signatures = sourceIdRows.get(candidate.sourceRecordId);
    if (!signatures.has(signature)) signatures.set(signature, []);
    signatures.get(signature).push(index);
  }
  const conflictingSourceIdRows = new Set();
  for (const signatures of sourceIdRows.values()) {
    if (signatures.size > 1) {
      for (const indexes of signatures.values()) for (const index of indexes) conflictingSourceIdRows.add(index);
    }
  }

  // Array.find uses the first duplicate ID. Keep existing and new records
  // separate so reversal lookup never includes a row created in this import.
  const requestedSourceIds = new Set(rows.filter(row => row && row.sourceRecordId && !row.reversalOfActivityId).map(row => row.sourceRecordId));
  const firstActivityById = new Map();
  if (requestedSourceIds.size || rows.some(row => row?.reversalOfActivityId)) {
    for (const activity of existingActivities) {
      if (!firstActivityById.has(activity.activityId)) firstActivityById.set(activity.activityId, activity);
    }
  }
  const createdActivityById = new Map();
  let activeActivityById = null;
  const sourceActivities = new Map();
  const indexObservation = (observation) => {
    if (observation.accountId !== accountId || !observation.activityId || !requestedSourceIds.has(observation.sourceRecordId)) return;
    let candidates = sourceActivities.get(observation.sourceRecordId);
    if (!candidates) sourceActivities.set(observation.sourceRecordId, candidates = new Set());
    candidates.add(observation.activityId);
  };
  if (requestedSourceIds.size) for (const observation of existingObservations) indexObservation(observation);
  const transitions = new Map();
  const workingActivity = (activity) => transitions.has(activity.activityId)
    ? { ...activity, ...transitions.get(activity.activityId) } : activity;

  // Native Map keys preserve strict field identity in the lookup. The separate
  // occurrence key stays local and only counts exact incoming composites.
  const compositeFields = activity => [
    activity.institutionId, activity.accountId, activity.currency,
    activity.effectiveDate, activity.normalizedDescription ?? activity.sourceDescription ?? "",
    activity.sourceAction ?? "",
  ];
  const ambiguousGroupMarker = Symbol("ambiguous-composite-group");
  const ambiguousCompositeGroups = new Map();
  const compositeGroupNode = (activity, create) => {
    let node = ambiguousCompositeGroups;
    for (const field of compositeFields(activity)) {
      if (typeof field === "number" && Number.isNaN(field)) return null;
      if (!node.has(field)) {
        if (!create) return null;
        node.set(field, new Map());
      }
      node = node.get(field);
    }
    return node;
  };
  const samePostingEvidence = (left, right) => left.lifecycleStatus === right.lifecycleStatus &&
    (left.postedDate ?? null) === (right.postedDate ?? null) &&
    (left.settlementDate ?? null) === (right.settlementDate ?? null);
  const decimalKey = activity => {
    // Incoming monetary rows require string currencies. Do not coerce an
    // unrelated retained object's currency while building this lookup.
    if (Number.isSafeInteger(activity.amountMinor) && typeof activity.currency !== "string") return null;
    const decimal = exactSignedDecimal(activity);
    if (decimal === null) return null;
    const negative = decimal.startsWith("-");
    const [whole, fraction = ""] = (negative ? decimal.slice(1) : decimal).split(".");
    const normalized = (whole.replace(/^0+/, "") || "0") + "." + fraction.replace(/0+$/, "");
    return (negative && normalized !== "0." ? "-" : "") + normalized;
  };
  let compositeIndex = null;
  // SoFi's Type is provider metadata, not a stable transaction ID. A changed
  // Type or an observed transfer separator change opens review rather than adding money.
  const sofiOverlap = institutionId === "sofi" && sourceFormat === "sofi-csv-v1";
  const sofiVisibleIndex = new Map();
  const sofiVisibleKey = activity => {
    const fields = compositeFields(activity).slice(0, -1);
    if (!fields.every(field => typeof field === "string")) return null;
    const amount = decimalKey(activity);
    const key = sofiTransferDescriptionKey(fields[4]);
    return amount === null ? null : JSON.stringify([...fields.slice(0,4), key === null ? ["literal", fields[4]] : ["transfer", key], amount]);
  };
  const compositeBucket = (activity, create) => {
    let node = compositeIndex;
    for (const field of compositeFields(activity)) {
      if (typeof field === "number" && Number.isNaN(field)) return null;
      if (!node.has(field)) {
        if (!create) return null;
        node.set(field, new Map());
      }
      node = node.get(field);
    }
    return node;
  };
  const rawMoney = Symbol("raw-money"), decimalMoney = Symbol("decimal-money");
  const amountBucket = (bucket, kind, key, create) => {
    if (!bucket.has(kind)) {
      if (!create) return null;
      bucket.set(kind, new Map());
    }
    const amounts = bucket.get(kind);
    if (!amounts.has(key)) {
      if (!create) return null;
      amounts.set(key, new Map());
    }
    return amounts.get(key);
  };
  const rawBucket = (bucket, activity, create) => {
    const minor = activity.amountMinor, decimal = activity.amountDecimal ?? null;
    if (Number.isNaN(minor) || Number.isNaN(decimal)) return null;
    const minors = amountBucket(bucket, rawMoney, minor, create);
    if (!minors) return null;
    if (!minors.has(decimal)) {
      if (!create) return null;
      minors.set(decimal, new Map());
    }
    return minors.get(decimal);
  };
  const getCompositeIndex = () => {
    if (compositeIndex) return;
    compositeIndex = new Map();
    // Historical accepted evidence remains review-only. Last-wins active IDs
    // preserve the original evidence validity rule, distinct from Array.find.
    activeActivityById = new Map(existingActivities.map(activity => [activity.activityId, activity]));
    const compositeEvidence = [...existingActivities, ...existingCompositeEvidence.filter(evidence => {
      const active = activeActivityById.get(evidence.activityId);
      return active && active.institutionId === evidence.institutionId &&
        active.accountId === evidence.accountId && active.currency === evidence.currency;
    })];
    for (const evidence of compositeEvidence) {
      if (evidence.institutionId !== institutionId || evidence.accountId !== accountId) continue;
      if (sofiOverlap) {
        const key = sofiVisibleKey(evidence);
        if (key !== null) {
          if (!sofiVisibleIndex.has(key)) sofiVisibleIndex.set(key, new Set());
          sofiVisibleIndex.get(key).add(evidence.activityId);
        }
      }
      const bucket = compositeBucket(evidence, true);
      if (!bucket) continue;
      rawBucket(bucket, evidence, true)?.set(evidence.activityId, evidence);
      const decimal = decimalKey(evidence);
      if (decimal !== null) amountBucket(bucket, decimalMoney, decimal, true).set(evidence.activityId, evidence);
    }
  };
  const compositeCandidatesByRow = new Map(), candidateUseCounts = new Map(), possibleOverlapRows = new Set();
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    if (!row || row.valid === false || row.sourceRecordId || row.reversalOfActivityId ||
        !isCalendarDate(row.effectiveDate) || typeof row.sourceDescription !== "string") continue;
    const incoming = { ...row, institutionId, accountId }, candidates = new Set();
    const decimal = decimalKey(incoming);
    getCompositeIndex();
    const bucket = compositeBucket(incoming, false);
    if (bucket) {
      const matches = [rawBucket(bucket, incoming, false), decimal === null ? null : amountBucket(bucket, decimalMoney, decimal, false)];
      candidateAmounts: for (const amounts of matches) for (const evidence of amounts?.values() ?? []) {
        if (sameComposite(evidence, incoming)) {
          candidates.add(evidence.activityId);
          if (candidates.size === 2) break candidateAmounts;
        }
      }
    }
    if (!candidates.size && sofiOverlap) {
      const possible = sofiVisibleIndex.get(sofiVisibleKey(incoming));
      if (possible?.size) {
        possibleOverlapRows.add(rowIndex);
        for (const id of possible) {
          candidates.add(id);
          if (candidates.size === 2) break;
        }
      }
    }
    compositeCandidatesByRow.set(rowIndex, candidates);
    for (const candidateId of candidates) candidateUseCounts.set(candidateId, (candidateUseCounts.get(candidateId) ?? 0) + 1);
    if (candidates.size > 1) compositeGroupNode(incoming, true).set(ambiguousGroupMarker, true);
  }

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    if (!row || row.valid === false || !isCalendarDate(row.effectiveDate) ||
        (row.postedDate !== null && row.postedDate !== undefined && !isCalendarDate(row.postedDate)) ||
        typeof row.sourceDescription !== "string" ||
        (((row.amountMinor !== null && row.amountMinor !== undefined) || (row.amountDecimal !== null && row.amountDecimal !== undefined)) && (typeof row.currency !== "string" || !/^[A-Z]{3}$/.test(row.currency))) ||
        (row.amountMinor !== null && row.amountMinor !== undefined && !Number.isSafeInteger(row.amountMinor)) ||
        (row.amountDecimal !== null && row.amountDecimal !== undefined && (typeof row.amountDecimal !== "string" || !/^-?\d+(?:\.\d+)?$/.test(row.amountDecimal))) ||
        (row.amountMinor !== null && row.amountMinor !== undefined && row.amountDecimal !== null && row.amountDecimal !== undefined)) {
      counts.rejected++;
      counts.rowsRecognized++;
      observations.push({ rowOrdinal: row?.rowOrdinal ?? rowIndex + 1, accountId, institutionId, sourceRecordId: row?.sourceRecordId ?? null, sourceFields: row?.sourceFields ?? {}, sourceRowFingerprint: row?.sourceRowFingerprint ?? null, activityId: null, disposition: "rejected", reasonCode: row?.errorCode ?? "invalid-row" });
      continue;
    }

    counts.rowsRecognized++;
    if (coverageStart === null || row.effectiveDate < coverageStart) coverageStart = row.effectiveDate;
    if (coverageEnd === null || row.effectiveDate > coverageEnd) coverageEnd = row.effectiveDate;
    if (conflictingSourceIdRows.has(rowIndex)) {
      counts.review++;
      observations.push({
        rowOrdinal: row.rowOrdinal ?? rowIndex + 1,
        accountId, institutionId,
        sourceRecordId: row.sourceRecordId,
        activityId: null,
        sourceFields: row.sourceFields ?? {},
        disposition: "review",
        reasonCode: "source-id-conflict-within-file",
        sourceRowFingerprint: row.sourceRowFingerprint ?? null,
      });
      continue;
    }
    const incoming = { ...row, accountId, institutionId };
    let match = null;
    let disposition = "created";
    let reasonCode = null;

    if (row.reversalOfActivityId) {
      match = firstActivityById.get(row.reversalOfActivityId) ?? null;
      if (!match) {
        disposition = "review"; reasonCode = "reversal-target-not-found";
      } else if (match.institutionId !== institutionId || match.accountId !== accountId) {
        match = null;
        disposition = "review"; reasonCode = "reversal-target-out-of-scope";
      } else if (!validReversalAmount(match, incoming)) {
        match = null;
        disposition = "review"; reasonCode = "invalid-reversal-amount";
      } else {
        disposition = "matched";
        events.push({
          eventType: "reversal", activityId: match.activityId,
          observationRowOrdinal: row.rowOrdinal, reversalAmountMinor: row.amountMinor ?? null,
          reversalAmountDecimal: row.amountDecimal ?? null,
          currency: row.currency ?? null, appendOnly: true,
        });
      }
    } else if (row.sourceRecordId) {
      const unique = [];
      for (const id of sourceActivities.get(row.sourceRecordId) ?? []) {
        const activity = firstActivityById.get(id) ?? createdActivityById.get(id);
        if (activity && activity.institutionId === institutionId && activity.accountId === accountId) {
          unique.push(workingActivity(activity));
          // Only uniqueness matters; two candidates already require review.
          if (unique.length === 2) break;
        }
      }
      if (unique.length > 1) {
        disposition = "review"; reasonCode = "source-id-multiple-candidates";
      } else if (unique.length === 1) {
        match = unique[0];
        if (match.currency !== (row.currency ?? null) || match.amountMinor !== (row.amountMinor ?? null) ||
            (match.amountDecimal ?? null) !== (row.amountDecimal ?? null)) {
          if (row.correctionOfActivityId === match.activityId) {
            disposition = "matched";
            events.push({ eventType: "correction", activityId: match.activityId, observationRowOrdinal: row.rowOrdinal, priorAmountMinor: match.amountMinor ?? null, proposedAmountMinor: row.amountMinor ?? null, appendOnly: true });
          } else {
            disposition = "review"; reasonCode = "source-id-conflict";
          }
        } else if (manualPosting.has(match.activityId) && ['posted','pending','reversed','corrected'].includes(incoming.lifecycleStatus) &&
            incoming.lifecycleStatus !== match.lifecycleStatus) {
          // Re-imported source evidence cannot silently undo an explicit user
          // status correction. Identity review and status confirmation differ.
          disposition = 'review'; reasonCode = 'user-confirmed-posting-conflict';
        } else if (match.lifecycleStatus === 'posted' && incoming.lifecycleStatus === 'posted' &&
            (match.effectiveDate !== incoming.effectiveDate || (match.postedDate ?? null) !== (incoming.postedDate ?? null) || (match.settlementDate ?? null) !== (incoming.settlementDate ?? null))) {
          disposition = 'review'; reasonCode = 'source-id-date-conflict';
        } else if (isPendingPostedTransition(match, incoming)) {
          disposition = "matched";
          events.push({ eventType: "lifecycle-transition", activityId: match.activityId, from: "pending", to: "posted", effectiveDate: row.effectiveDate, postedDate: row.postedDate ?? null, settlementDate: row.settlementDate ?? null, observationRowOrdinal: row.rowOrdinal, appendOnly: true });
          transitions.set(match.activityId, { lifecycleStatus: "posted", effectiveDate: row.effectiveDate, postedDate: row.postedDate ?? null, settlementDate: row.settlementDate ?? null });
        } else {
          disposition = "matched";
        }
      }
    } else {
      const candidates = compositeCandidatesByRow.get(rowIndex) ?? new Set();
      if (candidates.size === 1) {
        const [candidateId] = candidates;
        const active = activeActivityById.get(candidateId);
        if (!possibleOverlapRows.has(rowIndex) && candidateUseCounts.get(candidateId) === 1 && !compositeGroupNode(incoming, false)?.has(ambiguousGroupMarker) &&
            exactSignedDecimal(incoming) !== null &&
            active && samePostingEvidence(active, incoming)) {
          match = active;
          disposition = "matched";
        } else {
          disposition = "review";
          reasonCode = candidateUseCounts.get(candidateId) > 1 || compositeGroupNode(incoming, false)?.has(ambiguousGroupMarker)
            ? "ambiguous-composite-match" : "insufficient-composite-evidence";
        }
      } else if (candidates.size > 1) {
        disposition = "review"; reasonCode = "ambiguous-composite-match";
      }
    }

    let activityId = match?.activityId ?? null;
    if (disposition === "created") {
      activityId = idFactory();
      activities.push({ ...incoming, activityId, processingStatus: "processed" });
      if (!createdActivityById.has(activityId)) createdActivityById.set(activityId, activities.at(-1));
      counts.created++;
    } else if (disposition === "matched") {
      counts.matched++;
    } else if (disposition === "review") {
      counts.review++;
    }

    observations.push({
      rowOrdinal: row.rowOrdinal ?? observations.length + 1, accountId, institutionId,
      sourceRecordId: row.sourceRecordId ?? null, activityId: disposition === "review" ? null : activityId,
      sourceFields: row.sourceFields ?? {}, disposition, reasonCode,
      sourceRowFingerprint: row.sourceRowFingerprint ?? null,
    });
    indexObservation(observations.at(-1));
  }

  const unresolved = counts.review > 0 || counts.rejected > 0;
  return {
    status: unresolved ? "needs-review" : "processed",
    activities, observations, events, counts,
    coverageStart, coverageEnd,
  };
}
