import test from "node:test";
import assert from "node:assert/strict";
import {
  TABLES,
  oid,
  optionKey,
  detectLanguage,
  convertQuestion,
  resolvePrice,
  planAcademicMigration,
  summarizePlan,
  planHash,
} from "./lib/academicMigration.js";

import { fixture, mappedTests } from "./lib/academicMigrationFixture.js";
const q = {
  _id: oid("q"),
  question: "Question in English?",
  options: ["One", "Two", "Three", "Four"],
  answer: 1,
  details: "Explanation",
  image: null,
};
const ctx = {
  questionID: oid("v2-q"),
  subjectID: oid("sub"),
  topicID: null,
  examID: oid("exam"),
  testID: oid("test"),
  embeddedSubjectID: oid("embedded"),
};
test("option keys preserve legacy ordering including >26", () => {
  assert.equal(optionKey(0), "A");
  assert.equal(optionKey(25), "Z");
  assert.equal(optionKey(26), "AA");
});
test("convert English question, keep original IDs and zero-based answer", () => {
  const { doc, review } = convertQuestion(q, ctx);
  assert.equal(doc.correctOptionKey, "B");
  assert.deepEqual(
    doc.content.en.options.map((o) => o.content.text),
    q.options,
  );
  assert.equal(doc.legacyReference.subjectID, ctx.embeddedSubjectID);
  assert.equal(doc.subjectID, ctx.subjectID);
  assert.equal(doc.status, "draft");
  assert.ok(review.includes("single_latin_script_draft_review"));
});
test("Hindi with English technical terms remains a single Hindi variant", () => {
  const hi = {
    ...q,
    question: "CPU का मुख्य कार्य क्या है?",
    options: ["Process data", "Input", "Memory", "Output"],
    details: "CPU processes instructions.",
  };
  const { doc, review } = convertQuestion(hi, ctx);
  assert.deepEqual(doc.availableLanguages, ["hi"]);
  assert.deepEqual(Object.keys(doc.content), ["hi"]);
  assert.equal(doc.content.hi.question.text, hi.question);
  assert.deepEqual(
    doc.content.hi.options.map((o) => o.content.text),
    hi.options,
  );
  assert.equal(doc.content.hi.explanation.text, hi.details);
  assert.equal(doc.correctOptionKey, "B");
  assert.ok(review.includes("mixed_script_hindi_primary_draft_review"));
  assert.equal(
    detectLanguage({
      ...hi,
      question: "किस data structure में FIFO principle follow होता है?",
    }).language,
    "hi",
  );
  assert.equal(
    detectLanguage({ ...hi, question: "CPU का full form?" }).language,
    "hi",
  );
});
test("primary question stem decides language, not the options or explanation", () => {
  assert.equal(
    detectLanguage({
      ...q,
      question: "प्रश्न",
      options: ["A", "B"],
      details: "English explanation",
    }).language,
    "hi",
  );
  assert.equal(
    detectLanguage({
      ...q,
      question: "What is अर्थशास्त्र?",
      options: ["एक", "दो"],
      details: "हिंदी",
    }).language,
    "en",
  );
  assert.equal(
    detectLanguage({
      ...q,
      question: "What is a CPU?",
      details: "कंप्यूटर का उत्तर",
    }).language,
    "en",
  );
});
test("neutral numeric questions stay pending and never get fabricated language variants", () => {
  const neutral = {
    ...q,
    question: "2 + 5 = ?",
    options: ["7", "8", "9", "10"],
    details: "The answer is 7",
  };
  assert.equal(
    detectLanguage(neutral).reason,
    "language_neutral_question_skipped",
  );
  assert.equal(convertQuestion(neutral, ctx).doc, undefined);
  assert.equal(
    detectLanguage({ ...neutral, question: "२ + ५ = ?" }).reason,
    "language_neutral_question_skipped",
  );
  assert.equal(
    detectLanguage({ ...neutral, question: "x + 5 = 9" }).reason,
    "language_neutral_question_skipped",
  );
  assert.equal(
    detectLanguage({ ...neutral, question: "" }).reason,
    "language_neutral_question_skipped",
  );
});
test("uncertain mixed text and parallel bilingual sentences stay pending", () => {
  assert.equal(
    detectLanguage({ ...q, question: "हिंदी English" }).reason,
    "mixed_script_language_review",
  );
  assert.equal(
    detectLanguage({ ...q, question: "What is CPU? CPU क्या है?" }).reason,
    "possible_bilingual_question_review",
  );
  assert.deepEqual(
    convertQuestion({ ...q, question: "हिंदी English" }, ctx, "hi").doc
      .availableLanguages,
    ["hi"],
  );
});
test("invalid answer stays as draft null, image preserved, missing explanations omitted", () => {
  const { doc, review } = convertQuestion(
    { ...q, answer: 4, image: "https://example.com/p.png", details: "" },
    ctx,
  );
  assert.equal(doc.correctOptionKey, null);
  assert.equal(doc.questionImage.url, "https://example.com/p.png");
  assert.equal(doc.content.en.explanation, undefined);
  assert.ok(review.includes("invalid_answer_index"));
  assert.equal(
    convertQuestion({ ...q, image: "not-url" }, ctx).reason,
    "invalid_image_reference",
  );
});
test("invalid options and price are not repaired", () => {
  assert.equal(
    convertQuestion({ ...q, options: ["a", ""] }, ctx).reason,
    "invalid_options",
  );
  assert.equal(
    resolvePrice({ type: "paid", price: 0 }).reason,
    "paid_nonpositive_price",
  );
  assert.equal(
    resolvePrice({ type: "paid", price: 19 }).reason,
    "price_unit_unverified",
  );
  assert.deepEqual(resolvePrice({ type: "paid", price: 19 }, {}, "rupees"), {
    accessType: "paid",
    pricePaise: 1900,
  });
  assert.deepEqual(
    resolvePrice(
      { type: "paid", price: 0 },
      { accessType: "free", pricePaise: 0 },
    ),
    { accessType: "free", pricePaise: 0 },
  );
});
test("actual mapping metadata covers 56 tests, 107 groups and 2948 synthetic occurrences", async () => {
  const f = fixture();
  const p = await planAcademicMigration(f);
  const s = summarizePlan(p);
  assert.equal(p.ledger.length, 2948);
  assert.equal(p.tests.length, 56);
  assert.equal(p.catalog.length, 107);
  assert.ok(s.plannedInserts.subjects >= 10);
  assert.equal(s.plannedInserts.topics, 20);
  assert.ok(s.plannedInserts.questions_v2 > 0);
  assert.ok(s.plannedInserts.tests_v2 > 0);
  assert.equal(s.pendingTestReasons.unresolved_exam_reference, 2);
  assert.ok(
    p.ops.tests_v2.every(
      (t) =>
        t.status === "draft" &&
        t.sections.reduce((n, x) => n + x.questions.length, 0) ===
          mappedTests.find((m) => m.sourceID === t.legacyTestID).questionCount,
    ),
  );
  assert.ok(
    p.ops.exam_patterns.every(
      (x) => x.timing.mode === "overall" && x.status === "draft",
    ),
  );
  assert.ok(
    p.tests
      .filter((t) => t.reasons?.includes("unresolved_exam_reference"))
      .every((t) => t.candidateSourceExamIDs.length === 1),
  );
  for (const doc of p.ops.tests_v2)
    for (const section of doc.sections)
      for (const q of section.questions)
        assert.ok(p.ops.questions_v2.some((x) => x._id === q.questionID));
  console.log("Synthetic metadata coverage:", JSON.stringify(s.plannedInserts));
});
test("neutral question leaves its whole legacy test pending instead of creating an incomplete paper", async () => {
  const f = fixture(),
    baseline = await planAcademicMigration(f);
  const candidate = baseline.tests.find((t) => t.state === "create");
  assert.ok(candidate);
  const source = f.source.tests.find((t) => t._id === candidate.legacyTestID);
  const q = source.subjects[0].questions[0];
  q.question = "2 + 5 = ?";
  q.options = ["7", "8", "9", "10"];
  const plan = await planAcademicMigration(f);
  const row = plan.ledger.find(
    (r) =>
      r.legacyReference.testID === source._id &&
      r.legacyReference.subjectID === source.subjects[0]._id &&
      r.legacyReference.questionID === q._id,
  );
  assert.equal(row.state, "pending");
  assert.equal(row.reason, "language_neutral_question_skipped");
  assert.ok(
    plan.tests
      .find((t) => t.legacyTestID === source._id)
      .reasons.includes("incomplete_question_group"),
  );
  assert.ok(!plan.ops.tests_v2.some((t) => t.legacyTestID === source._id));
  assert.equal(plan.ledger.length, 2948);
});
test("same input gives same hash; simulated successful rerun creates zero new records", async () => {
  const f = fixture();
  const p = await planAcademicMigration(f);
  const p2 = await planAcademicMigration(f);
  assert.equal(planHash(p, {}), planHash(p2, {}));
  for (const k of TABLES) f.target[k].push(...p.ops[k]);
  const rerun = await planAcademicMigration(f);
  for (const k of TABLES) assert.equal(rerun.ops[k].length, 0, k);
  assert.notEqual(planHash(p, {}), planHash(rerun, {}));
});
test("changed source order or M3 parent reference aborts", async () => {
  const f = fixture();
  f.source.tests[0].subjects[0].questions.reverse();
  await assert.rejects(
    planAcademicMigration(f),
    /Source question identity\/order changed/,
  );
  const g = fixture();
  g.target.exams[0].categoryID = oid("wrong");
  await assert.rejects(planAcademicMigration(g), /M3 exam reference/);
});
test("same-fingerprint different answer or order is not merged; same question in one test is pending", async () => {
  const f = fixture();
  const qs = f.source.tests[0].subjects[0].questions;
  qs[1].question = qs[0].question;
  qs[1].answer = 0;
  qs[2].question = qs[0].question;
  const p = await planAcademicMigration(f);
  const rows = p.ledger.filter(
    (r) =>
      r.legacyReference.testID === f.source.tests[0]._id &&
      r.legacyReference.subjectID === f.source.tests[0].subjects[0]._id,
  );
  assert.equal(rows[1].reason, "fingerprint_content_or_identity_conflict");
  assert.equal(rows[2].reason, "duplicate_canonical_question_within_test");
  assert.equal(
    p.tests.find((t) => t.legacyTestID === f.source.tests[0]._id).state,
    "pending",
  );
});
test("cross-test exact duplicate is reused with independent legacy ledger rows", async () => {
  const f = fixture();
  const first = f.source.tests[0].subjects[0].questions[0];
  const to = f.source.tests.find(
    (t) =>
      t._id !== f.source.tests[0]._id && t.examID === f.source.tests[0].examID,
  ).subjects[0].questions[0];
  to.question = first.question;
  to.options = first.options;
  to.answer = first.answer;
  to.details = first.details;
  const p = await planAcademicMigration(f);
  const one = p.ledger.find((r) => r.legacyReference.questionID === first._id);
  const two = p.ledger.find((r) => r.legacyReference.questionID === to._id);
  assert.equal(two.state, "canonical_reuse");
  assert.equal(two.targetQuestionID, one.targetQuestionID);
  assert.notEqual(
    two.legacyReference.questionID,
    one.legacyReference.questionID,
  );
});
test("unknown override keys fail closed", async () => {
  const f = fixture();
  f.options = { languageOverrides: { nonsense: "hi" } };
  await assert.rejects(
    planAcademicMigration(f),
    /Override points to unknown source record/,
  );
});
