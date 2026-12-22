import "dotenv/config";
import mongoose from "mongoose";
import dns from "node:dns";

import { generateQuestionFingerprints } from "../library/questionFingerprint/index.js";

dns.setServers(["8.8.8.8", "1.1.1.1"]);

// ========================================
// REVIEWED DUPLICATE MAPPING
// Duplicate ID -> Original ID
// ========================================

const duplicateMapping = new Map([
  ["6b277ab943ef8e24e3d92d8a", "6b277a8343ef8e24e3d92d81"],
  ["6b277ae843ef8e24e3d92d9b", "6b277a8343ef8e24e3d92d81"],
  ["6b277ab943ef8e24e3d92d8e", "6b277a8343ef8e24e3d92d85"],
  ["6b277ac443ef8e24e3d92d96", "6b277a8343ef8e24e3d92d85"],
  ["6b277ae943ef8e24e3d92d9f", "6b277a8343ef8e24e3d92d85"],
]);

// ========================================
// COMPARE COMPLETE QUESTION DATA
// ========================================

const comparableQuestionData = (question) => ({
  subjectID: question.subjectID,
  topicID: question.topicID ?? null,
  tags: question.tags ?? [],
  availableLanguages: question.availableLanguages,
  questionImage: question.questionImage ?? null,
  content: question.content,
  questionType: question.questionType,
  correctOptionKey: question.correctOptionKey,
  difficulty: question.difficulty,
  examIDs: question.examIDs ?? [],
  sourceMetadata: question.sourceMetadata ?? null,
  previousYearReferences: question.previousYearReferences ?? [],
  legacyReference: question.legacyReference ?? null,
  schemaVersion: question.schemaVersion,
});

const stableJSON = (value) => {
  const plain = JSON.parse(JSON.stringify(value));

  const sortKeys = (item) => {
    if (Array.isArray(item)) {
      return item.map(sortKeys);
    }

    if (item && typeof item === "object") {
      return Object.fromEntries(
        Object.keys(item)
          .sort()
          .map((key) => [key, sortKeys(item[key])]),
      );
    }

    return item;
  };

  return JSON.stringify(sortKeys(plain));
};

// ========================================
// APPLY MIGRATION
// ========================================

const runMigration = async () => {
  let session;

  try {
    const expectedDB = process.argv
      .find((arg) => arg.startsWith("--db="))
      ?.split("=")[1];

    const shouldApply = process.argv.includes("--apply");

    // Restrict migration to development database
    if (expectedDB !== "testpro_v2_dev" || expectedDB !== process.env.DB_NAME) {
      throw new Error("Migration is restricted to testpro_v2_dev");
    }

    if (!process.env.MONGO_URI) {
      throw new Error("MONGO_URI is missing");
    }

    await mongoose.connect(process.env.MONGO_URI, {
      dbName: expectedDB,
      autoIndex: false,
      autoCreate: false,
    });

    console.log("Database connected:", mongoose.connection.name);

    const collection = mongoose.connection.collection("questions_v2");

    const questions = await collection.find({}).toArray();

    // Stop if database changed since review
    if (questions.length !== 11) {
      throw new Error(
        "Question count changed. Run a new duplicate audit before migration.",
      );
    }

    const questionMap = new Map(
      questions.map((question) => [question._id.toString(), question]),
    );

    const operations = [];
    const fingerprintOwners = new Map();

    let canonicalCount = 0;
    let duplicateCount = 0;

    // ========================================
    // PREPARE MIGRATION OPERATIONS
    // ========================================

    for (const question of questions) {
      const questionID = question._id.toString();

      const originalID = duplicateMapping.get(questionID);

      // ----------------------------------------
      // Process verified duplicate
      // ----------------------------------------

      if (originalID) {
        const original = questionMap.get(originalID);

        if (!original) {
          throw new Error(`Original question not found: ${originalID}`);
        }

        if (original.duplicateOf) {
          throw new Error(
            "Original question cannot itself be a linked duplicate",
          );
        }

        // Compare actual content and metadata before linking
        const sameData =
          stableJSON(comparableQuestionData(question)) ===
          stableJSON(comparableQuestionData(original));

        if (!sameData) {
          throw new Error(
            `Question metadata or content differs: ${questionID}`,
          );
        }

        // Handle previously migrated duplicate
        if (question.duplicateOf) {
          if (
            question.duplicateOf.toString() !== originalID ||
            question.status !== "archived"
          ) {
            throw new Error(
              `Unexpected existing duplicate link: ${questionID}`,
            );
          }

          if (question.fingerprints?.en || question.fingerprints?.hi) {
            throw new Error(
              `Linked duplicate still has fingerprints: ${questionID}`,
            );
          }

          duplicateCount++;
          continue;
        }

        // Only archive the reviewed draft copies
        if (question.status !== "draft" || original.status !== "draft") {
          throw new Error(`Question status has changed: ${questionID}`);
        }

        operations.push({
          updateOne: {
            filter: {
              _id: question._id,
              __v: question.__v ?? 0,
              status: "draft",
            },

            update: {
              $set: {
                status: "archived",
                duplicateOf: original._id,
                updatedAt: new Date(),
              },

              $unset: {
                fingerprints: "",
              },

              $inc: {
                __v: 1,
              },
            },
          },
        });

        duplicateCount++;

        continue;
      }

      // ----------------------------------------
      // Process original question
      // ----------------------------------------

      if (question.duplicateOf) {
        throw new Error(`Unexpected duplicate mapping: ${questionID}`);
      }

      const fingerprints = generateQuestionFingerprints(question);

      const languages = question.availableLanguages || [];

      if (
        languages.length === 0 ||
        languages.some((lang) => !fingerprints[lang])
      ) {
        throw new Error(`Fingerprint generation failed: ${questionID}`);
      }

      // Check remaining canonical records
      for (const [language, fingerprint] of Object.entries(fingerprints)) {
        const key = `${language}:${fingerprint}`;

        if (fingerprintOwners.has(key)) {
          throw new Error(
            `Unresolved duplicate: ${questionID} and ${fingerprintOwners.get(key)}`,
          );
        }

        fingerprintOwners.set(key, questionID);
      }

      canonicalCount++;

      // Skip already updated fingerprints
      if (
        stableJSON(question.fingerprints ?? {}) === stableJSON(fingerprints)
      ) {
        continue;
      }

      operations.push({
        updateOne: {
          filter: {
            _id: question._id,
            __v: question.__v ?? 0,
          },

          update: {
            $set: {
              fingerprints,
            },

            $inc: {
              __v: 1,
            },
          },
        },
      });
    }

    // ========================================
    // SHOW MIGRATION PLAN
    // ========================================

    console.log({
      mode: shouldApply ? "APPLY" : "DRY_RUN",

      totalQuestions: questions.length,

      canonicalQuestions: canonicalCount,

      duplicateQuestions: duplicateCount,

      pendingOperations: operations.length,
    });

    // No writes without --apply
    if (!shouldApply) {
      console.log("Plan verified. No database records modified.");

      return;
    }

    if (operations.length === 0) {
      console.log("Migration already completed.");

      return;
    }

    // ========================================
    // EXECUTE DATABASE TRANSACTION
    // ========================================

    session = await mongoose.startSession();

    await session.withTransaction(async () => {
      const result = await collection.bulkWrite(operations, {
        ordered: true,
        session,
      });

      if (result.matchedCount !== operations.length) {
        throw new Error("Database records changed during migration");
      }
    });

    console.log("Fingerprint migration completed successfully.");

    console.log({
      totalQuestions: questions.length,

      canonicalQuestions: canonicalCount,

      archivedDuplicates: duplicateCount,

      processedOperations: operations.length,
    });

    console.log("No questions were permanently deleted.");
  } catch (error) {
    console.error("Migration failed:", error.message);

    process.exitCode = 1;
  } finally {
    if (session) {
      await session.endSession();
    }

    await mongoose.disconnect();
  }
};

runMigration();
