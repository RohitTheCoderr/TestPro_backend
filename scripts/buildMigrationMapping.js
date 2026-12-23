import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildMigrationMapping,
  outputDocuments,
} from "./lib/migrationMapping.js";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectDirectory = path.resolve(scriptDirectory, "..");

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    throw new Error(`Unable to read valid JSON from ${filePath}: ${error.message}`);
  }
}

export function runBuildMigrationMapping() {
  const auditPath = path.join(
    projectDirectory,
    "migration",
    "reports",
    "legacy-audit.json",
  );
  const proposalPath = path.join(
    projectDirectory,
    "migration",
    "reports",
    "proposed-mapping.json",
  );
  const outputDirectory = path.join(projectDirectory, "migration", "mapping");

  const audit = readJson(auditPath);
  const proposal = readJson(proposalPath);
  const result = buildMigrationMapping(audit, proposal);
  const documents = outputDocuments(audit, result);

  fs.mkdirSync(outputDirectory, { recursive: true });
  for (const [fileName, document] of Object.entries(documents)) {
    const filePath = path.join(outputDirectory, fileName);
    const contents = typeof document === "string"
      ? document
      : `${JSON.stringify(document, null, 2)}\n`;
    fs.writeFileSync(filePath, contents, "utf8");
  }

  console.log(
    `Built Phase M2 mappings from local M1 reports: ${result.categoryMappings.length} categories, ` +
    `${result.examMappings.length} exams, ${result.subjectMappings.length} subject groups, ` +
    `${result.topicMappings.length} topics, ${result.testMappings.length} tests, ` +
    `${result.counts.questions} question occurrences. No database connection or writes performed.`,
  );
  return result;
}

if (process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    runBuildMigrationMapping();
  } catch (error) {
    console.error(`Phase M2 mapping generation failed: ${error.message}`);
    process.exitCode = 1;
  }
}
