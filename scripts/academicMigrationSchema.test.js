import test from "node:test";
import assert from "node:assert/strict";
import {
  TABLES,
  oid,
  convertQuestion,
  planAcademicMigration,
  planHash,
} from "./lib/academicMigration.js";
import { fixture } from "./lib/academicMigrationFixture.js";
import { validate } from "./lib/academicMigrationModels.js";

// Requires the project's existing mongoose dependency, but no DB connection.
// Run locally BEFORE executing the migration.
test("actual Mongoose model hooks validate synthetic migration documents and rerun", async () => {
  const f = fixture();
  const baseline = await planAcademicMigration(f);
  const p = await planAcademicMigration({ ...f, validate });
  assert.equal(p.ledger.length, 2948);
  assert.equal(p.tests.length, 56);
  for (const table of TABLES)
    assert.equal(
      p.ops[table].length,
      baseline.ops[table].length,
      "Actual V2 schema changed plan count: " + table,
    );
  assert.ok(
    p.ops.questions_v2.every((q) => q.fingerprints?.en && q.status === "draft"),
  );
  for (const q of p.ops.questions_v2)
    if (q.correctOptionKey === null) assert.equal(q.status, "draft");
  const rerunPlan = await planAcademicMigration({ ...f, validate });
  assert.equal(
    planHash(rerunPlan, {}),
    planHash(p, {}),
    "Mongoose generated non-deterministic fields",
  );
  for (const table of TABLES) f.target[table].push(...p.ops[table]);
  const next = await planAcademicMigration({ ...f, validate });
  for (const table of TABLES) assert.equal(next.ops[table].length, 0, table);
});

test("Mongoose validates a Hindi question with English technical terms", async () => {
  const q = {
    _id: oid("mixed-q"),
    question: "CPU का मुख्य कार्य क्या है?",
    options: ["Process data", "Input", "Memory", "Output"],
    answer: 0,
    details: "CPU processes instructions.",
  };
  const ctx = {
    questionID: oid("mixed-v2-q"),
    subjectID: oid("mixed-sub"),
    topicID: null,
    examID: null,
    testID: oid("mixed-test"),
    embeddedSubjectID: oid("mixed-embedded"),
  };
  const { doc } = convertQuestion(q, ctx);
  const valid = await validate("questions_v2", doc);
  assert.deepEqual(valid.availableLanguages, ["hi"]);
  assert.equal(valid.content.hi.question.text, q.question);
  assert.equal(valid.correctOptionKey, "A");
  assert.ok(valid.fingerprints.hi);
});
