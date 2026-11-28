import { semanticSearch } from './semantic.js';
import { DEPARTMENTS } from './departments.js';

const RTI_ID_PREFIX_RE = /^RTI-\d{2,4}(?:-\d{0,4})?$/;
const DEPT_STOP_WORDS = new Set(['and', 'the', 'for', 'rti', 'dept', 'department', 'local', 'bodies']);

function matchDepartments(rawQuery) {
  const qLower = rawQuery.trim().toLowerCase();
  const qTokens = (qLower.match(/[a-z0-9]+/g) || []).filter(
    (w) => w.length >= 3 && !DEPT_STOP_WORDS.has(w)
  );
  const scores = new Map();

  for (const d of DEPARTMENTS) {
    const idLower = d.id.toLowerCase();
    const nameLower = d.name.toLowerCase();
    const shortName = nameLower.split('(')[0].trim();
    if (qLower === idLower || qLower === nameLower || qLower === shortName) {
      scores.set(d.id, 0.85);
      continue;
    }

    const nameWords = new Set(
      (nameLower.match(/[a-z0-9]+/g) || []).filter((w) => w.length >= 3 && !DEPT_STOP_WORDS.has(w))
    );
    const hasExactToken = qTokens.some((tok) => tok === idLower || nameWords.has(tok));
    const hasNameSubstring = qLower.length >= 4 && nameLower.includes(qLower);

    if (hasExactToken || hasNameSubstring) {
      scores.set(d.id, 0.78);
    }
  }
  return scores;
}

// Search previously answered RTI records for similar requests
export function findSimilarRecords(records = [], text, excludeId, k = 5) {
  const corpus = records
    .filter((r) => r.status === 'responded' && r.finalResponse && r.id !== excludeId)
    .map((r) => ({ id: r.id, text: `${r.subject} ${r.description}`, record: r }));
  return semanticSearch(text, corpus, k);
}

/**
 * Search eligible responded public archive records by exact RTI ID,
 * bounded RTI ID prefix, department ID/name, and semantic subject/description relevance.
 */
export function searchArchiveRecords(records = [], rawQuery = '', k = 10) {
  const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  if (!query) return [];

  const eligible = records.filter((r) => r && r.status === 'responded' && r.finalResponse);
  if (!eligible.length) return [];

  const qUpper = query.toUpperCase();
  const isIdPrefixQuery = qUpper.length <= 20 && RTI_ID_PREFIX_RE.test(qUpper);
  const deptMatches = matchDepartments(query);
  const semanticHits = findSimilarRecords(eligible, query, null, eligible.length);
  const semanticMap = new Map(semanticHits.map((h) => [h.id, h.score]));

  const ranked = [];
  for (const r of eligible) {
    const idUpper = typeof r.id === 'string' ? r.id.toUpperCase() : '';
    const isExactId = idUpper === qUpper;
    const isPrefixId = !isExactId && isIdPrefixQuery && idUpper.startsWith(qUpper);
    const deptScore = deptMatches.get(r.departmentId) || 0;
    const semScore = semanticMap.get(r.id) || 0;

    if (!isExactId && !isPrefixId && !deptScore && !semScore) continue;

    let tier = 0;
    let score = semScore;
    if (isExactId) {
      tier = 5;
      score = 1;
    } else if (isPrefixId) {
      tier = 4;
      score = 0.95;
    } else if (deptScore && semScore) {
      tier = 3;
      score = Math.min(0.94, Math.max(deptScore, semScore) + 0.08);
    } else if (deptScore) {
      tier = 2;
      score = deptScore;
    } else {
      tier = 1;
      score = Math.min(0.94, semScore);
    }

    const responseTs = r.responseDate ? new Date(r.responseDate).getTime() : 0;
    ranked.push({ id: r.id, record: r, score, tier, responseTs });
  }

  return ranked
    .sort((a, b) => b.tier - a.tier || b.score - a.score || b.responseTs - a.responseTs)
    .slice(0, k)
    .map(({ id, record, score }) => ({ id, record, score }));
}

export function findSimilar(db, text, excludeId, k = 5) {
  return findSimilarRecords(db?.records || [], text, excludeId, k);
}

export const toSimilar = (hits) =>
  hits.map((h) => ({
    id: h.id,
    subject: h.record.subject,
    departmentId: h.record.departmentId,
    score: Math.round(h.score * 100),
  }));

// What a citizen is allowed to see (hides AI draft and internal details)
export function citizenView(r) {
  const { draft, ai, assignedOfficerId, ...rest } = r;
  return { ...rest, ai: { category: ai?.category, departmentId: ai?.departmentId } };
}
