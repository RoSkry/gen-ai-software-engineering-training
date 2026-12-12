// Rule-based ticket classifier. Pure and deterministic: same text in, same result out.
//
// Category: every keyword found adds its weight to its category (multi-word phrase = 2,
// single word = 1). The top-scoring category wins, and
//   share      = top / sum of all category scores   (how unambiguous the winner is)
//   strength   = min(1, top / 4)                    (how much evidence there is)
//   confidence = round(0.6 * share + 0.4 * strength, 2)
// No category keyword at all -> "other" with confidence 0.2.
//
// bug_report vs technical_issue: a bug report is a defect WITH reproduction steps. When
// reproduction signals are present, the technical keywords count for bug_report instead of
// technical_issue (so bug_report wins); without them they count for technical_issue.
// The weak signals ("expected ... actual", numbered steps) alone do not override another topic:
// they need a technical keyword, or no other category matched. An explicit "to reproduce" does.
//
// Priority: first tier with a keyword hit, checked urgent -> high -> low; otherwise medium.

const CATEGORY_KEYWORDS = {
  account_access: [
    'login', 'log in', 'logged out', 'sign in', 'signin', 'password', '2fa', 'two-factor', 'two factor', 'mfa',
    // No bare "account": it also matched "accounting" and "charged on my account" (billing).
    'authenticator', 'locked out', 'account locked', 'unlock', 'username', 'verification code',
  ],
  technical_issue: [
    'error', 'crash', 'bug', 'exception', 'broken', 'fail', 'failure', 'timeout', 'time out', 'timed out',
    'freeze', 'frozen', 'not working', "doesn't work", 'does not work', 'not loading', "won't load", 'outage', 'slow',
  ],
  billing_question: [
    'payment', 'pay', 'paid', 'invoice', 'refund', 'charge', 'charged twice', 'billing', 'bill', 'subscription',
    'credit card', 'receipt', 'price', 'pricing', 'declined',
  ],
  feature_request: [
    'feature', 'feature request', 'enhancement', 'suggestion', 'would like', 'would be great', 'would be nice',
    'please add', 'add an option', 'could you add', 'wish', 'idea', 'improvement', 'support for',
  ],
};

// Signals that a defect report comes with reproduction steps.
const REPRO_KEYWORDS = ['steps to reproduce', 'to reproduce', 'reproduce', 'repro'];
const NUMBERED_STEPS_RE = /(?:^|\s)1[.)]\s+\S[\s\S]*?(?:^|\s)2[.)]\s+\S/;
const EXPECTED_ACTUAL_RE = /\bexpected\b[\s\S]*\bactual(?:ly)?\b/i;

// TASKS.md priority keywords, plus obvious spelling variants of them.
const PRIORITY_KEYWORDS = [
  ['urgent', ["can't access", 'cannot access', 'can not access', 'cant access', 'critical', 'production down',
    'production is down', 'security', 'urgent']],
  ['high', ['important', 'blocking', 'blocker', 'asap', 'as soon as possible']],
  ['low', ['minor', 'cosmetic', 'suggestion']],
];

const TIE_ORDER = ['bug_report', 'account_access', 'technical_issue', 'billing_question', 'feature_request'];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whole-word, case-insensitive matcher. Single words also match common inflections
 * (crash -> crashes/crashed/crashing) but never as a substring ("error" does not match "terror").
 */
function compile(keyword) {
  const words = keyword.split(/\s+/).map(escapeRe);
  const body = words.length > 1 ? words.join('\\s+') : `${words[0]}(?:s|es|ed|d|ing)?`;
  return new RegExp(`(?<![\\w-])${body}(?![\\w-])`, 'i');
}

const compileList = (list) => list.map((keyword) => ({ keyword, re: compile(keyword), weight: keyword.includes(' ') ? 2 : 1 }));
const CATEGORY_MATCHERS = Object.fromEntries(Object.entries(CATEGORY_KEYWORDS).map(([c, list]) => [c, compileList(list)]));
const REPRO_MATCHERS = compileList(REPRO_KEYWORDS);
const PRIORITY_MATCHERS = PRIORITY_KEYWORDS.map(([priority, list]) => [priority, compileList(list)]);

/** Normalise curly apostrophes so "can’t" matches "can't". */
const normalise = (text) => text.replace(/[‘’]/g, "'");

function findKeywords(text, matchers) {
  return matchers.filter(({ re }) => re.test(text));
}

function reproSignals(text) {
  const hits = findKeywords(text, REPRO_MATCHERS).map(({ keyword, weight }) => ({ keyword, weight }));
  // "to reproduce" also matches inside "steps to reproduce", and "reproduce" inside both:
  // keep only the longest overlapping phrase so one signal is not counted three times.
  const kept = hits.filter((h) => !hits.some((o) => o !== h && o.keyword.includes(h.keyword)));
  if (EXPECTED_ACTUAL_RE.test(text)) kept.push({ keyword: 'expected/actual', weight: 2 });
  if (NUMBERED_STEPS_RE.test(text)) kept.push({ keyword: 'numbered steps', weight: 1 });
  return kept;
}

/** Drop a keyword when a longer keyword containing it also matched ("charge" inside "charged twice"). */
function dropContained(hits) {
  return hits.filter((h) => !hits.some((o) => o !== h && o.keyword.includes(h.keyword)));
}

const round2 = (x) => Math.round(x * 100) / 100;

/**
 * @param {{subject?: string, description?: string}} ticket
 * @returns {{category, priority, confidence, reasoning, keywords_found, scores}}
 */
export function classify({ subject = '', description = '' }) {
  const text = normalise(`${subject}\n${description}`);

  const hitsByCategory = {};
  const scores = {};
  for (const [category, matchers] of Object.entries(CATEGORY_MATCHERS)) {
    const hits = dropContained(findKeywords(text, matchers));
    hitsByCategory[category] = hits.map((h) => h.keyword);
    scores[category] = hits.reduce((sum, h) => sum + h.weight, 0);
  }

  // A3: reproduction steps turn a technical problem into a bug report.
  const repro = reproSignals(text);
  scores.bug_report = 0;
  hitsByCategory.bug_report = [];
  // "expected ... actual" and a numbered list also occur in ordinary prose ("I expected a bill of
  // $10, the actual charge was $20" is a billing question). On their own they only make a bug
  // report when a technical keyword is present or no other topic matched; an explicit phrase
  // ("steps to reproduce", "to reproduce", "repro") always does.
  const explicit = repro.some((h) => REPRO_KEYWORDS.includes(h.keyword));
  const otherTopic = ['account_access', 'billing_question', 'feature_request'].some((c) => scores[c] > 0);
  if (repro.length > 0 && (explicit || scores.technical_issue > 0 || !otherTopic)) {
    scores.bug_report = repro.reduce((sum, h) => sum + h.weight, 0) + scores.technical_issue;
    hitsByCategory.bug_report = [...repro.map((h) => h.keyword), ...hitsByCategory.technical_issue];
    scores.technical_issue = 0;
    hitsByCategory.technical_issue = [];
  }

  const total = Object.values(scores).reduce((a, b) => a + b, 0);
  let category = 'other';
  let confidence = 0.2;
  let categoryReason = 'No category keywords found, so the ticket is classified as "other".';
  if (total > 0) {
    const top = Math.max(...Object.values(scores));
    const leaders = TIE_ORDER.filter((c) => scores[c] === top);
    category = leaders[0];
    const share = top / total;
    const strength = Math.min(1, top / 4);
    confidence = round2(0.6 * share + 0.4 * strength);
    categoryReason = `Category "${category}" scored ${top} of ${total} keyword points (${hitsByCategory[category].join(', ')})`
      + `${leaders.length > 1 ? `, tied with ${leaders.slice(1).join(', ')} and chosen by fixed precedence` : ''}`
      + `${category === 'bug_report' ? '; reproduction steps make it a bug report rather than a technical issue' : ''}.`;
  }

  let priority = 'medium';
  let priorityHits = [];
  for (const [tier, matchers] of PRIORITY_MATCHERS) {
    priorityHits = dropContained(findKeywords(text, matchers)).map((h) => h.keyword);
    if (priorityHits.length > 0) {
      priority = tier;
      break;
    }
  }
  const priorityReason = priorityHits.length > 0
    ? `Priority "${priority}" because of: ${priorityHits.join(', ')}.`
    : 'No priority keywords found, so priority defaults to "medium".';

  return {
    category,
    priority,
    confidence,
    reasoning: `${categoryReason} ${priorityReason} Confidence ${confidence}.`,
    keywords_found: [...new Set([...(category === 'other' ? [] : hitsByCategory[category]), ...priorityHits])],
    scores,
  };
}
