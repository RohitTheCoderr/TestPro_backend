import { createHash } from "node:crypto";
import { generateLanguageFingerprint } from "../../library/questionFingerprint/index.js";

export const TABLES = [
  "subjects",
  "topics",
  "questions_v2",
  "exam_patterns",
  "tests_v2",
];
export const id = (v) => v?.toHexString?.() ?? (typeof v === "string" ? v : "");
export const validID = (v) => /^[0-9a-f]{24}$/i.test(id(v));
export const oid = (...parts) =>
  digest(["testpro-academic-v1", ...parts]).slice(0, 24);
function normalized(v) {
  if (v?.toHexString) return v.toHexString();
  if (v instanceof Date) return { $date: v.toISOString() };
  if (Array.isArray(v)) return v.map(normalized);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .filter((k) => v[k] !== undefined)
        .map((k) => [k, normalized(v[k])]),
    );
  return v;
}
export const digest = (v) =>
  createHash("sha256")
    .update(JSON.stringify(normalized(v)))
    .digest("hex");
export const fingerprintSnapshot = (snap) =>
  digest(
    Object.fromEntries(
      Object.keys(snap)
        .sort()
        .map((k) => [
          k,
          [...snap[k]].sort((a, b) => id(a._id).localeCompare(id(b._id))),
        ]),
    ),
  );
const eq = (a, b) => digest(a) === digest(b);
const text = (v) => (typeof v === "string" ? v.trim() : "");
const slugOK = (s) =>
  typeof s === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s);
const groupKey = (t, s) => `${id(t)}:${id(s)}`;
export const questionKey = (t, s, q) => `${groupKey(t, s)}:${id(q)}`;
const unique = (xs) => [...new Set(xs)];
const langs = (xs) => ["en", "hi"].filter((l) => xs.includes(l));
function material(doc) {
  const { _id, createdAt, updatedAt, __v, ...rest } = doc;
  return rest;
}
function questionMeaning(doc) {
  // Preserve exact displayed text, order, option keys, answer, explanation,
  // media, scope, topic, and PYQ provenance. Ignore only migration identity.
  const { legacyReference, ...rest } = material(doc);
  return rest;
}
const exact = (a, b) => id(a._id) === id(b._id) && eq(material(a), material(b));
const goodLanguage = (l) => l === "en" || l === "hi";
function assert(c, message) {
  if (!c) throw new Error(message);
}
const referenceKey = (q) =>
  q.legacyReference
    ? questionKey(
        q.legacyReference.testID,
        q.legacyReference.subjectID,
        q.legacyReference.questionID,
      )
    : null;
export function optionKey(i) {
  let s = "";
  for (i++; i > 0; i = Math.floor((i - 1) / 26))
    s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

// Classify the original question stem, not the answer/explanation language.
// These markers are intentionally lightweight; they do not translate content.
const HINDI_MARKERS = new Set(
  "का की के को से में पर है हैं था थे थी क्या किस किसका किसके किसकी किसमें किसे किन कौन कौनसा कौनसी कितने कितनी कितना क्यों कैसे कब कहाँ कहां द्वारा लिए एवं और या नहीं नही होता होती होते होना किया गई गया दिए दिया निम्नलिखित निम्न सही गलत बताइए बताएं चुनिए चयन करें करता करती करते प्रकार तथा इसके इसमें इसका इसकी इनमें अनुसार".split(
    " ",
  ),
);
const ENGLISH_MARKERS = new Set(
  "what which who whom whose where when why how is are was were does do did can could should would has have had identify explain choose select following true false".split(
    " ",
  ),
);
function stemSignals(str) {
  const words = str.normalize("NFC").match(/[\p{L}\p{M}]+/gu) ?? [];
  const hi = words.filter(
    (w) => /\p{Script=Devanagari}/u.test(w) && /\p{L}/u.test(w),
  );
  const en = words.filter(
    (w) => /\p{Script=Latin}/u.test(w) && /\p{L}/u.test(w),
  );
  return {
    hi: hi.length,
    en: en.length,
    formulaTokensOnly:
      en.length > 0 &&
      en.every(
        (w) =>
          w.length === 1 ||
          /^(sin|cos|tan|cot|sec|csc|log|ln|lim|sqrt)$/i.test(w),
      ),
    hiCue: hi.filter((w) => HINDI_MARKERS.has(w)).length,
    enCue: en.filter((w) => ENGLISH_MARKERS.has(w.toLowerCase())).length,
  };
}
export function detectLanguage(q, override) {
  if (override !== undefined)
    return goodLanguage(override)
      ? { language: override, reason: "reviewer_override" }
      : { reason: "invalid_language_override" };
  const stem = text(q.question);
  const { hi, en, hiCue, enCue, formulaTokensOnly } = stemSignals(stem);
  // Numeric/symbol-only (or textless image) stems are intentionally deferred.
  // Do not infer a language from options or explanations for these questions.
  if ((!hi && !en) || (!hi && formulaTokensOnly && /[=+−*/×÷^<>√]/u.test(stem)))
    return { reason: "language_neutral_question_skipped" };
  if (en && !hi)
    return { language: "en", reason: "single_latin_script_draft_review" };
  if (hi && !en)
    return { language: "hi", reason: "single_devanagari_script_draft_review" };

  // Explicit parallel sentences, e.g. "What is CPU? CPU क्या है?",
  // require review rather than being silently split or labelled as bilingual.
  const clauses = stem.split(/[?？!।\n\r]+/u).map(stemSignals);
  if (
    clauses.some((c) => c.hiCue && !c.enCue) &&
    clauses.some((c) => c.enCue && !c.hiCue)
  )
    return { reason: "possible_bilingual_question_review" };

  if (hiCue && !enCue)
    return {
      language: "hi",
      reason: "mixed_script_hindi_primary_draft_review",
    };
  if (enCue && !hiCue)
    return {
      language: "en",
      reason: "mixed_script_english_primary_draft_review",
    };
  if (hiCue >= 2 && hiCue >= 2 * enCue && hi >= en)
    return {
      language: "hi",
      reason: "mixed_script_hindi_primary_draft_review",
    };
  if (enCue >= 2 && enCue >= 2 * hiCue && en >= hi)
    return {
      language: "en",
      reason: "mixed_script_english_primary_draft_review",
    };
  if (!hiCue && !enCue && hi >= 3 * en)
    return {
      language: "hi",
      reason: "mixed_script_hindi_primary_draft_review",
    };
  if (!hiCue && !enCue && en >= 3 * hi)
    return {
      language: "en",
      reason: "mixed_script_english_primary_draft_review",
    };
  return { reason: "mixed_script_language_review" };
}

export function convertQuestion(q, ctx, override) {
  const l = detectLanguage(q, override);
  if (!l.language) return { reason: l.reason };
  if (
    !Array.isArray(q.options) ||
    q.options.length < 2 ||
    q.options.some((o) => !text(o))
  )
    return { reason: "invalid_options" };
  let image = null;
  if (q.image != null && text(q.image)) {
    try {
      const u = new URL(text(q.image));
      if (!["https:", "http:"].includes(u.protocol)) throw Error();
      image = { url: text(q.image), publicID: null, altText: "" };
    } catch {
      return { reason: "invalid_image_reference" };
    }
  } else if (q.isImage === true) return { reason: "missing_image_reference" };
  if (!text(q.question) && !image) return { reason: "empty_question" };
  const options = q.options.map((o, i) => ({
    key: optionKey(i),
    content: { text: text(o), image: null },
  }));
  const answerValid =
    Number.isInteger(q.answer) && q.answer >= 0 && q.answer < options.length;
  const localized = {
    question: { text: text(q.question), image: null },
    options,
  };
  if (text(q.details))
    localized.explanation = { text: text(q.details), image: null };
  const doc = {
    _id: ctx.questionID,
    subjectID: ctx.subjectID,
    topicID: ctx.topicID ?? null,
    availableLanguages: [l.language],
    questionImage: image,
    content: { [l.language]: localized },
    questionType: "single_choice",
    correctOptionKey: answerValid ? options[q.answer].key : null,
    difficulty: "unspecified",
    examIDs: ctx.examID ? [ctx.examID] : [],
    legacyReference: {
      testID: ctx.testID,
      subjectID: ctx.embeddedSubjectID,
      questionID: id(q._id),
    },
    status: "draft",
    revision: 1,
    schemaVersion: 2,
  };
  return {
    doc,
    review: [
      l.reason,
      ...(answerValid ? [] : ["invalid_answer_index"]),
      ...(text(q.details) ? [] : ["missing_explanation"]),
      ...(ctx.topicID ? ["topic_group_assignment_review"] : []),
    ],
  };
}

export function resolvePrice(test, override = {}, priceUnit) {
  const access = override.accessType ?? test.type;
  if (!["free", "paid"].includes(access))
    return { reason: "unknown_access_type" };
  if (Object.hasOwn(override, "pricePaise")) {
    const p = override.pricePaise;
    return Number.isSafeInteger(p) &&
      ((access === "free" && p === 0) || (access === "paid" && p > 0))
      ? { accessType: access, pricePaise: p }
      : { reason: "invalid_price_override" };
  }
  if (access === "free")
    return test.price === 0 || test.price == null
      ? { accessType: access, pricePaise: 0 }
      : { reason: "free_nonzero_price" };
  if (
    typeof test.price !== "number" ||
    !Number.isFinite(test.price) ||
    test.price <= 0
  )
    return { reason: "paid_nonpositive_price" };
  if (!["rupees", "paise"].includes(priceUnit))
    return { reason: "price_unit_unverified" };
  const p = test.price * (priceUnit === "rupees" ? 100 : 1);
  return Number.isSafeInteger(Math.round(p)) &&
    Math.abs(p - Math.round(p)) < 1e-7 &&
    p > 0
    ? { accessType: access, pricePaise: Math.round(p) }
    : { reason: "invalid_price_conversion" };
}

function checkMapping(source, m) {
  const ts = new Map(m.tests.map((x) => [x.sourceID, x]));
  const gs = new Map(
    m.subjects.map((x) => [groupKey(x.sourceTestID, x.sourceID), x]),
  );
  assert(
    ts.size === m.tests.length && gs.size === m.subjects.length,
    "Duplicate mapping keys",
  );
  assert(
    source.tests.length === ts.size,
    "Source test count changed; refresh audit",
  );
  let groups = 0,
    questions = 0;
  for (const t of source.tests) {
    const row = ts.get(id(t._id));
    assert(
      row &&
        row.sourceName === t.title &&
        row.sourceTestType === t.test_type &&
        row.sourceExamID === id(t.examID),
      "Source test identity changed; refresh audit",
    );
    const subjects = t.subjects ?? [];
    assert(Array.isArray(subjects), "Invalid source subjects");
    let count = 0;
    for (const [i, s] of subjects.entries()) {
      const g = gs.get(groupKey(t._id, s._id));
      assert(
        g && g.sourceOrder === i && g.sourceName === s.name,
        "Source subject order or label changed; refresh audit",
      );
      assert(
        Array.isArray(s.questions) &&
          s.questions.length === g.sourceQuestionCount,
        "Source question count changed; refresh audit",
      );
      const qr = g.questionReferences;
      assert(
        Array.isArray(qr) && qr.length === s.questions.length,
        "Incomplete source question mapping",
      );
      for (const [j, q] of s.questions.entries()) {
        assert(
          qr[j].questionIndex === j && qr[j].legacyQuestionID === id(q._id),
          "Source question identity/order changed; refresh audit",
        );
        assert(validID(q._id), "Invalid source question ID");
      }
      count += s.questions.length;
      groups++;
    }
    assert(
      row.questionCount === count,
      "Source test question coverage changed",
    );
    questions += count;
  }
  assert(groups === gs.size, "Subject mapping coverage mismatch");
  return { ts, gs, questions, groups };
}

function checkOptions(options, source) {
  const keys = new Set([
    "priceUnit",
    "languageOverrides",
    "subjectOverrides",
    "testOverrides",
  ]);
  assert(
    options &&
      typeof options === "object" &&
      !Array.isArray(options) &&
      Object.keys(options).every((k) => keys.has(k)),
    "Unknown academic options",
  );
  assert(
    options.priceUnit == null ||
      ["rupees", "paise"].includes(options.priceUnit),
    "Invalid priceUnit",
  );
  const tids = new Set(),
    gids = new Set(),
    qids = new Set();
  for (const t of source.tests) {
    tids.add(id(t._id));
    for (const s of t.subjects) {
      gids.add(groupKey(t._id, s._id));
      for (const q of s.questions) qids.add(questionKey(t._id, s._id, q._id));
    }
  }
  for (const [k, allowed] of [
    ["languageOverrides", qids],
    ["subjectOverrides", gids],
    ["testOverrides", tids],
  ]) {
    const obj = options[k] ?? {};
    assert(
      obj && typeof obj === "object" && !Array.isArray(obj),
      "Invalid override object",
    );
    for (const [key, value] of Object.entries(obj)) {
      assert(allowed.has(key), "Override points to unknown source record");
      if (k === "languageOverrides")
        assert(goodLanguage(value), "Invalid language override");
      else {
        assert(
          value && typeof value === "object" && !Array.isArray(value),
          "Invalid record override",
        );
        if (k === "subjectOverrides") {
          assert(
            Object.keys(value).every((x) =>
              ["name", "slug", "topicName", "topicSlug"].includes(x),
            ) &&
              text(value.name) &&
              slugOK(value.slug),
            "Invalid subject override",
          );
          assert(
            (value.topicName == null && value.topicSlug == null) ||
              (text(value.topicName) && slugOK(value.topicSlug)),
            "Invalid topic override",
          );
        } else {
          assert(
            Object.keys(value).every((x) =>
              [
                "sourceExamID",
                "testType",
                "accessType",
                "pricePaise",
                "pyqDetails",
                "marking",
              ].includes(x),
            ),
            "Unknown test override field",
          );
          if (value.sourceExamID !== undefined)
            assert(validID(value.sourceExamID), "Invalid exam override");
          if (value.testType !== undefined)
            assert(
              ["mock", "sectional", "pyq", "practice"].includes(value.testType),
              "Invalid test type override",
            );
          if (value.accessType !== undefined)
            assert(
              ["free", "paid"].includes(value.accessType),
              "Invalid access type override",
            );
          if (value.pyqDetails !== undefined)
            assert(
              value.pyqDetails &&
                Object.keys(value.pyqDetails).every((x) =>
                  [
                    "year",
                    "examDate",
                    "shift",
                    "stage",
                    "paper",
                    "sourceReference",
                  ].includes(x),
                ),
              "Invalid PYQ override",
            );
          if (value.marking !== undefined)
            assert(
              value.marking &&
                Object.keys(value.marking).every((x) =>
                  ["correctMarks", "negativeMarks"].includes(x),
                ),
              "Invalid marking override",
            );
        }
      }
    }
  }
}

function canonicalSubject(g, override) {
  if (override)
    return {
      name: text(override.name),
      slug: override.slug,
      topicName: override.topicName ?? null,
      topicSlug: override.topicSlug ?? null,
      reason: "explicit_group_override",
    };
  if (
    g.proposedCanonicalName === "Computer Science" &&
    g.sourceName === "Computer Science"
  )
    return {
      name: "Computer Science",
      slug: "computer-science",
      topicName: null,
      topicSlug: null,
      reason: "explicit_source_label_after_target_reset",
    };
  if (
    g.sourceName === "हिंदी भाषा" &&
    g.sourceExamName === "(BPSC) School Teacher TRE 4.0"
  )
    return {
      name: "Hindi Language",
      slug: "hindi-language",
      topicName: null,
      topicSlug: null,
      reason: "explicit_hindi_language_section_label",
    };
  if (
    g.proposedCanonicalName &&
    slugOK(g.proposedCanonicalSlug) &&
    g.action !== "manual_review"
  )
    return {
      name: g.proposedCanonicalName,
      slug: g.proposedCanonicalSlug,
      topicName: g.proposedTopicName ?? null,
      topicSlug: g.proposedTopicSlug ?? null,
      reason: "M2_group_proposal",
    };
  // Broken exam references can be resolved via explicit override. The section
  // labels themselves are well-defined; do not invent an exam association.
  const clear = {
    "Quantitative Aptitude": ["Quantitative Aptitude", "quantitative-aptitude"],
    "General Intelligence & Reasoning": ["Reasoning", "reasoning"],
    "General Intelligence and Reasoning": ["Reasoning", "reasoning"],
    "General Awareness": ["General Awareness", "general-awareness"],
    "English Comprehension": ["English Comprehension", "english-comprehension"],
  }[g.sourceName];
  if (clear)
    return {
      name: clear[0],
      slug: clear[1],
      topicName: null,
      topicSlug: null,
      reason: "explicit_section_label",
    };
  return null;
}

function markingFor(test, exam, override) {
  if (override.marking) {
    const { correctMarks, negativeMarks } = override.marking;
    if (
      typeof correctMarks === "number" &&
      Number.isFinite(correctMarks) &&
      correctMarks > 0 &&
      typeof negativeMarks === "number" &&
      Number.isFinite(negativeMarks) &&
      negativeMarks >= 0
    )
      return { correctMarks, negativeMarks, unattemptedMarks: 0 };
    return null;
  }
  // Legacy submit stores +1 for correct; legacy detailed result subtracts
  // examDetails.negativeMark || 0. This is NOT an official exam pattern.
  const n = exam?.examDetails?.negativeMark;
  if (n != null && (typeof n !== "number" || !Number.isFinite(n) || n < 0))
    return null;
  return { correctMarks: 1, negativeMarks: n || 0, unattemptedMarks: 0 };
}

export async function planAcademicMigration({
  source,
  target,
  mappings,
  categoryExamMap,
  options = {},
  validate = async (_table, d) => d,
}) {
  const { ts, gs, questions, groups } = checkMapping(source, mappings);
  checkOptions(options, source);
  const srcExams = new Map(source.exams.map((e) => [id(e._id), e]));
  const targetCats = new Map(target.categories.map((e) => [id(e._id), e]));
  const targetExams = new Map(target.exams.map((e) => [id(e._id), e]));
  const verifiedExamMap = new Map();
  const appliedCats = categoryExamMap.categories.filter(
    (c) => c.status === "created_or_reused" && validID(c.targetID),
  );
  const appliedExams = categoryExamMap.exams.filter(
    (e) => e.status === "created_or_reused" && validID(e.targetID),
  );
  assert(
    appliedCats.length === 3 && appliedExams.length === 6,
    "Expected successful M3 mapping",
  );
  for (const c of appliedCats)
    assert(
      targetCats.has(c.targetID) &&
        source.categories.some((x) => id(x._id) === c.sourceID),
      "M3 category reference missing",
    );
  for (const m of appliedExams) {
    const cat = appliedCats.find(
      (c) => c.sourceID === id(srcExams.get(m.sourceID)?.categoryID),
    );
    assert(
      cat &&
        cat.targetID === m.targetCategoryID &&
        targetExams.has(m.targetID) &&
        id(targetExams.get(m.targetID).categoryID) === cat.targetID,
      "M3 exam reference missing or mismatched",
    );
    verifiedExamMap.set(m.sourceID, m.targetID);
  }
  const ops = Object.fromEntries(TABLES.map((k) => [k, []]));
  const known = Object.fromEntries(
    TABLES.map((k) => [
      k,
      new Map((target[k] ?? []).map((d) => [id(d._id), d])),
    ]),
  );
  const uk = Object.fromEntries(TABLES.map((k) => [k, new Map()]));
  const uniqueKey = (table, d) => {
    switch (table) {
      case "subjects":
        return d.slug;
      case "topics":
        return id(d.subjectID) + ":" + d.slug;
      case "questions_v2":
        return referenceKey(d);
      case "exam_patterns":
        return [id(d.examID), d.slug, d.version].join(":");
      case "tests_v2":
        return id(d.legacyTestID) || null;
    }
  };
  const testSlugKey = (d) =>
    [id(d.examID), id(d.subjectID), id(d.topicID), d.slug].join(":");
  const testSlugs = new Map();
  const fpMap = new Map();
  function index(table, d) {
    const k = uniqueKey(table, d);
    if (k) {
      if (uk[table].has(k) && id(uk[table].get(k)._id) !== id(d._id))
        throw new Error("Existing duplicate unique identity: " + table);
      uk[table].set(k, d);
    }
    if (table === "tests_v2") {
      const sk = testSlugKey(d);
      if (testSlugs.has(sk) && id(testSlugs.get(sk)._id) !== id(d._id))
        throw new Error("Existing duplicate test slug");
      testSlugs.set(sk, d);
    }
    if (table === "questions_v2" && !d.duplicateOf && d.status !== "archived") {
      for (const l of d.availableLanguages ?? []) {
        const fp = generateLanguageFingerprint(d, l);
        if (fp) {
          const k = l + ":" + fp;
          const list = fpMap.get(k) ?? [];
          list.push(d);
          fpMap.set(k, list);
        }
      }
    }
  }
  for (const table of TABLES)
    for (const d of known[table].values()) index(table, d);
  async function prepare(table, raw) {
    try {
      return { doc: await validate(table, raw) };
    } catch (e) {
      return {
        reason:
          "schema_validation:" +
          ((e?.validationPaths ?? []).join(",") || "document"),
      };
    }
  }
  function register(table, doc) {
    const own = known[table].get(id(doc._id)),
      byKey = uk[table].get(uniqueKey(table, doc));
    if (own)
      return exact(own, doc)
        ? { doc: own, state: "existing" }
        : { reason: "target_id_conflict" };
    if (byKey) return { reason: "target_identity_conflict" };
    if (table === "tests_v2" && testSlugs.has(testSlugKey(doc)))
      return { reason: "target_slug_conflict" };
    known[table].set(id(doc._id), doc);
    index(table, doc);
    ops[table].push(doc);
    return { doc, state: "create" };
  }
  async function add(table, raw) {
    const res = await prepare(table, raw);
    return res.doc ? register(table, res.doc) : res;
  }
  const catalog = [],
    ledger = [],
    tests = [],
    sourceOrder = [...source.tests].sort(
      (a, b) => ts.get(id(a._id)).sourceOrder - ts.get(id(b._id)).sourceOrder,
    );
  const qidCounts = new Map();
  for (const t of sourceOrder)
    for (const s of t.subjects)
      for (const q of s.questions)
        qidCounts.set(id(q._id), (qidCounts.get(id(q._id)) ?? 0) + 1);
  // Build subject/topic catalog from exact per-group mappings, not test title guesses.
  const resolutions = new Map();
  for (const t of sourceOrder)
    for (const s of t.subjects) {
      const key = groupKey(t._id, s._id),
        g = gs.get(key);
      const spec = canonicalSubject(g, options.subjectOverrides?.[key]);
      if (!spec) {
        resolutions.set(key, { reason: "ambiguous_subject" });
        catalog.push({
          groupKey: key,
          state: "pending",
          reason: "ambiguous_subject",
        });
        continue;
      }
      const subj = await add("subjects", {
        _id: oid("subject", spec.slug),
        name: spec.name,
        slug: spec.slug,
        status: true,
      });
      if (!subj.doc) {
        resolutions.set(key, subj);
        catalog.push({ groupKey: key, state: "pending", reason: subj.reason });
        continue;
      }
      let topic = null;
      if (
        ts.get(id(t._id)).classification === "independent_learning" &&
        spec.topicSlug
      ) {
        assert(
          slugOK(spec.topicSlug) && text(spec.topicName),
          "Invalid mapped topic",
        );
        // M2 proposed the topic from both embedded grouping and test context;
        // each question still needs review before publishing.
        topic = await add("topics", {
          _id: oid("topic", spec.slug, spec.topicSlug),
          subjectID: id(subj.doc._id),
          name: spec.topicName,
          slug: spec.topicSlug,
          parentTopicID: null,
          ancestorIDs: [],
          status: true,
        });
        if (!topic.doc) {
          resolutions.set(key, topic);
          catalog.push({
            groupKey: key,
            state: "pending",
            reason: topic.reason,
          });
          continue;
        }
      }
      const resolution = {
        subjectID: id(subj.doc._id),
        topicID: topic?.doc ? id(topic.doc._id) : null,
        reason: spec.reason,
      };
      resolutions.set(key, resolution);
      catalog.push({ groupKey: key, state: "resolved", ...resolution });
    }
  const allSeenRefs = new Set();
  for (const t of sourceOrder) {
    const tid = id(t._id),
      tm = ts.get(tid),
      over = options.testOverrides?.[tid] ?? {},
      sourceExamID = over.sourceExamID ?? id(t.examID);
    const practice = tm.classification === "independent_learning";
    const targetExamID = practice ? null : verifiedExamMap.get(sourceExamID);
    const sourceExam = srcExams.get(sourceExamID);
    const candidate = source.exams
      .filter((e) => id(e.examDetails?._id) === id(t.examID))
      .map((e) => id(e._id));
    const perTest = new Set(),
      sectionPlans = [],
      testReview = [],
      reasons = [];
    if (!practice && !targetExamID) reasons.push("unresolved_exam_reference");
    const testType = over.testType ?? tm.suggestedTestType;
    if (
      practice
        ? testType !== "practice"
        : !["mock", "pyq", "sectional"].includes(testType)
    )
      reasons.push("unverified_test_type");
    const price = resolvePrice(t, over, options.priceUnit);
    if (price.reason) reasons.push(price.reason);
    const duration =
      typeof t.duration === "number" &&
      Number.isSafeInteger(t.duration * 60) &&
      t.duration > 0
        ? t.duration * 60
        : null;
    if (duration === null) reasons.push("invalid_duration_minutes");
    const marking = markingFor(t, sourceExam, over);
    if (!marking) reasons.push("invalid_legacy_marking");
    const pyq = testType === "pyq" ? over.pyqDetails : null;
    if (
      testType === "pyq" &&
      !(Number.isInteger(pyq?.year) && pyq.year >= 1900 && pyq.year <= 2100)
    )
      reasons.push("missing_pyq_metadata");
    for (const [si, s] of t.subjects.entries()) {
      const sid = id(s._id),
        gkey = groupKey(tid, sid),
        res = resolutions.get(gkey),
        selected = [],
        sectionLanguages = [];
      for (const [qi, q] of s.questions.entries()) {
        const key = questionKey(tid, sid, q._id);
        assert(!allSeenRefs.has(key), "Duplicate legacy question triplet");
        allSeenRefs.add(key);
        const row = {
          legacyReference: {
            testID: tid,
            subjectID: sid,
            questionID: id(q._id),
          },
          subjectOrder: si + 1,
          questionOrder: qi + 1,
        };
        let outcome, converted;
        if (!res?.subjectID)
          outcome = { reason: res?.reason ?? "unresolved_subject" };
        else if (!practice && !targetExamID)
          outcome = { reason: "unresolved_exam_reference" };
        else {
          converted = convertQuestion(
            q,
            {
              questionID:
                qidCounts.get(id(q._id)) === 1
                  ? id(q._id)
                  : oid("question", key),
              subjectID: res.subjectID,
              topicID: res.topicID,
              examID: targetExamID,
              testID: tid,
              embeddedSubjectID: sid,
            },
            options.languageOverrides?.[key],
          );
          if (!converted.doc) outcome = converted;
          else {
            if (testType === "pyq" && Number.isInteger(pyq?.year))
              converted.doc.previousYearReferences = [
                { ...pyq, examID: targetExamID },
              ];
            const p = await prepare("questions_v2", converted.doc);
            if (!p.doc) outcome = p;
            else {
              const lex = uk.questions_v2.get(key),
                own = known.questions_v2.get(id(p.doc._id));
              if (lex || own) outcome = register("questions_v2", p.doc);
              else {
                const matches = new Map();
                for (const l of p.doc.availableLanguages) {
                  const fp = generateLanguageFingerprint(p.doc, l);
                  for (const m of fpMap.get(l + ":" + fp) ?? [])
                    matches.set(id(m._id), m);
                }
                if (matches.size) {
                  const exactMatches = [...matches.values()].filter((m) =>
                    eq(questionMeaning(m), questionMeaning(p.doc)),
                  );
                  // If there are conflicting fingerprint matches, never arbitrarily reuse one.
                  if (exactMatches.length !== 1 || matches.size !== 1)
                    outcome = {
                      reason: "fingerprint_content_or_identity_conflict",
                    };
                  else if (perTest.has(id(exactMatches[0]._id)))
                    outcome = {
                      reason: "duplicate_canonical_question_within_test",
                    };
                  else
                    outcome = {
                      doc: exactMatches[0],
                      state: "canonical_reuse",
                    };
                } else outcome = register("questions_v2", p.doc);
              }
            }
          }
        }
        if (outcome.doc && perTest.has(id(outcome.doc._id)))
          outcome = { reason: "duplicate_canonical_question_within_test" };
        if (outcome.doc) {
          const qid = id(outcome.doc._id);
          perTest.add(qid);
          selected.push({
            questionID: qid,
            questionRevision: outcome.doc.revision,
            order: qi + 1,
          });
          sectionLanguages.push(...outcome.doc.availableLanguages);
          ledger.push({
            ...row,
            state: outcome.state,
            targetQuestionID: qid,
            review: converted?.review ?? [],
          });
          if (converted?.review?.includes("invalid_answer_index"))
            testReview.push("invalid_answer_index_on_draft_question");
        } else
          ledger.push({ ...row, state: "pending", reason: outcome.reason });
      }
      if (!selected.length || selected.length !== s.questions.length)
        reasons.push("incomplete_question_group");
      if (!res?.subjectID) reasons.push("unresolved_subject");
      const ll = langs(sectionLanguages);
      if (ll.length > 1)
        testReview.push(
          "mixed_section_languages_require_publish_eligibility_review",
        );
      sectionPlans.push({
        _id: oid("test-section", tid, sid),
        subjectID: res?.subjectID,
        topicID: res?.topicID ?? null,
        name: text(s.name),
        order: si + 1,
        questions: selected,
        languages: ll,
      });
    }
    if (
      practice &&
      (unique(sectionPlans.map((s) => s.subjectID)).length !== 1 ||
        !sectionPlans[0]?.subjectID)
    )
      reasons.push("practice_requires_single_subject");
    if (practice && sectionPlans.some((s) => s.questions.length > 200))
      reasons.push("practice_section_exceeds_controller_limit");
    const availableLanguages = langs(sectionPlans.flatMap((s) => s.languages));
    if (practice && availableLanguages.length > 1)
      testReview.push(
        "mixed_practice_languages_require_publish_eligibility_review",
      );
    if (!availableLanguages.length) reasons.push("no_available_language");
    if (!slugOK(tm.proposedCanonicalSlug)) reasons.push("invalid_test_slug");
    let pattern = null;
    if (!reasons.length && !practice) {
      const sections = sectionPlans.map(
        ({ subjectID, name, order, questions, languages }) => ({
          key: "section-" + order,
          subjectID,
          name,
          totalQuestions: questions.length,
          marking,
          availableLanguages: languages,
        }),
      );
      const signature = digest({
        examID: targetExamID,
        sections,
        timing: { mode: "overall", durationSeconds: duration },
        availableLanguages,
      });
      const patternID = oid("pattern", signature);
      const raw = {
        _id: patternID,
        examID: targetExamID,
        name: "Legacy migration pattern " + signature.slice(0, 12),
        slug: "legacy-" + signature.slice(0, 24),
        version: 1,
        availableLanguages,
        defaultLanguage: availableLanguages[0],
        sections: sections.map((s) => ({
          ...s,
          _id: oid("pattern-section", patternID, s.key),
        })),
        timing: {
          mode: "overall",
          durationSeconds: duration,
          groups: [],
          allowEarlyGroupSubmit: false,
        },
        rules: {
          allowLanguageSwitch: availableLanguages.length > 1,
          navigationWithinGroup: "free",
          autoSubmitOnTimeout: true,
        },
        status: "draft",
        schemaVersion: 2,
      };
      const p = await add("exam_patterns", raw);
      if (!p.doc) reasons.push("pattern_" + p.reason);
      else pattern = p.doc;
      testReview.push(
        "legacy_displayed_scoring_and_overall_timing_not_official_rules",
      );
    }
    if (reasons.length) {
      tests.push({
        legacyTestID: tid,
        title: t.title,
        state: "pending",
        questionCount: tm.questionCount,
        reasons: unique(reasons),
        candidateSourceExamIDs: candidate,
      });
      continue;
    }
    const topicID =
      practice && unique(sectionPlans.map((s) => s.topicID)).length === 1
        ? sectionPlans[0].topicID
        : null;
    const raw = {
      _id: tid,
      title: text(t.title),
      slug: tm.proposedCanonicalSlug,
      testType,
      examID: practice ? null : targetExamID,
      patternID: pattern ? id(pattern._id) : null,
      patternVersion: pattern ? pattern.version : null,
      subjectID: practice ? sectionPlans[0].subjectID : null,
      topicID,
      availableLanguages,
      defaultLanguage: availableLanguages[0],
      sections: sectionPlans.map((s, i) => ({
        _id: s._id,
        patternSectionID: pattern ? id(pattern.sections[i]._id) : null,
        subjectID: s.subjectID,
        name: s.name,
        order: s.order,
        questions: s.questions,
      })),
      practiceSettings: practice
        ? {
            durationSeconds: duration,
            correctMarks: marking.correctMarks,
            negativeMarks: marking.negativeMarks,
            showExplanationAfterAnswer: true,
          }
        : null,
      submissionSettings: { autoSubmitOnTimeout: !practice },
      pyqDetails: pyq ?? null,
      accessType: price.accessType,
      pricePaise: price.pricePaise,
      status: "draft",
      legacyTestID: tid,
      schemaVersion: 2,
    };
    const r = await add("tests_v2", raw);
    tests.push(
      r.doc
        ? {
            legacyTestID: tid,
            title: t.title,
            state: r.state,
            targetTestID: id(r.doc._id),
            questionCount: tm.questionCount,
            review: unique(["draft_publication_review", ...testReview]),
          }
        : {
            legacyTestID: tid,
            title: t.title,
            state: "pending",
            questionCount: tm.questionCount,
            reasons: [r.reason],
          },
    );
  }
  assert(
    ledger.length === questions &&
      tests.length === source.tests.length &&
      catalog.length === groups,
    "Migration coverage failure",
  );
  return {
    ops,
    ledger,
    tests,
    catalog,
    sourceQuestionCount: questions,
    sourceTestCount: source.tests.length,
    sourceFingerprint: fingerprintSnapshot(source),
    targetFingerprint: fingerprintSnapshot(target),
  };
}

export function summarizePlan(plan) {
  const tally = (items) =>
    items.reduce((a, i) => ((a[i.state] = (a[i.state] ?? 0) + 1), a), {});
  const reasons = (items) =>
    items
      .filter((i) => i.state === "pending")
      .flatMap((i) => i.reasons ?? [i.reason])
      .reduce((a, r) => ((a[r] = (a[r] ?? 0) + 1), a), {});
  return {
    plannedInserts: Object.fromEntries(
      TABLES.map((k) => [k, plan.ops[k].length]),
    ),
    questionOccurrences: tally(plan.ledger),
    tests: tally(plan.tests),
    subjectGroups: tally(plan.catalog),
    pendingQuestionReasons: reasons(plan.ledger),
    pendingTestReasons: reasons(plan.tests),
    sourceQuestionCount: plan.sourceQuestionCount,
    sourceTestCount: plan.sourceTestCount,
  };
}
export function planHash(plan, options) {
  return digest({
    version: 1,
    options,
    sourceFingerprint: plan.sourceFingerprint,
    targetFingerprint: plan.targetFingerprint,
    ops: plan.ops,
    ledger: plan.ledger,
    tests: plan.tests,
    catalog: plan.catalog,
  });
}
