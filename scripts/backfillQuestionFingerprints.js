import "dotenv/config";
import mongoose from "mongoose";
import dns from "node:dns";

import { generateQuestionFingerprints } from "../library/questionFingerprint/index.js";

// Reuse existing backend DNS configuration
dns.setServers(["8.8.8.8", "1.1.1.1"]);

// ========================================
// FINGERPRINT MIGRATION - DRY RUN
// ========================================

const runMigration = async () => {
  try {
    const expectedDB = process.argv
      .find((arg) => arg.startsWith("--db="))
      ?.split("=")[1];

    if (!expectedDB || expectedDB !== process.env.DB_NAME) {
      throw new Error(
        "Provide the correct development database name using --db=YOUR_DB_NAME",
      );
    }

    if (!process.env.MONGO_URI) {
      throw new Error("MONGO_URI is missing");
    }

    // Connect without modifying model indexes
    await mongoose.connect(process.env.MONGO_URI, {
      dbName: expectedDB,
      autoIndex: false,
      autoCreate: false,
    });

    console.log("Database connected:", mongoose.connection.name);

    const collection = mongoose.connection.collection("questions_v2");

    const questions = await collection
      .find({})
      .sort({
        createdAt: 1,
        _id: 1,
      })
      .toArray();

    const fingerprintGroups = new Map();

    const invalidQuestions = [];
    const existingDuplicates = [];

    let validQuestions = 0;

    // ========================================
    // SCAN ALL QUESTIONS
    // ========================================

    for (const question of questions) {
      const questionID = question._id.toString();

      // Skip previously linked duplicates
      if (question.duplicateOf) {
        existingDuplicates.push({
          questionID,

          duplicateOf: question.duplicateOf.toString(),

          status: question.status,
        });

        continue;
      }

      const fingerprints = generateQuestionFingerprints(question);

      const languages = question.availableLanguages || [];

      const missingLanguages = languages.filter((lang) => !fingerprints[lang]);

      if (languages.length === 0 || missingLanguages.length > 0) {
        invalidQuestions.push({
          questionID,

          reason: "Unable to generate all language fingerprints",

          missingLanguages,
        });

        continue;
      }

      validQuestions++;

      // Group fingerprints by language
      for (const [language, fingerprint] of Object.entries(fingerprints)) {
        const groupKey = `${language}:${fingerprint}`;

        if (!fingerprintGroups.has(groupKey)) {
          fingerprintGroups.set(groupKey, []);
        }

        fingerprintGroups.get(groupKey).push({
          questionID,

          language,

          question: question.content?.[language]?.question?.text || "",

          correctAnswer:
            question.content?.[language]?.options?.find(
              (option) => option.key === question.correctOptionKey,
            )?.content || null,

          status: question.status,

          createdAt: question.createdAt,
        });
      }
    }

    // ========================================
    // IDENTIFY DUPLICATE GROUPS
    // ========================================

    const duplicateGroups = [];

    for (const [key, records] of fingerprintGroups.entries()) {
      if (records.length > 1) {
        duplicateGroups.push({
          fingerprint: key,
          records,
        });
      }
    }

    // ========================================
    // MIGRATION REPORT
    // ========================================

    const report = {
      mode: "DRY_RUN",

      database: mongoose.connection.name,

      totalQuestions: questions.length,

      validQuestions,

      existingLinkedDuplicates: existingDuplicates.length,

      duplicateGroups: duplicateGroups.length,

      invalidQuestions: invalidQuestions.length,

      details: {
        duplicateGroups,
        invalidQuestions,
        existingDuplicates,
      },
    };

    console.log(JSON.stringify(report, null, 2));

    console.log("\nDry run completed. No database records modified.");
  } catch (error) {
    console.error("Migration failed:", error.message);

    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

runMigration();
