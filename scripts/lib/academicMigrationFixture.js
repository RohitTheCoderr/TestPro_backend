import fs from "node:fs/promises";
import { TABLES } from "./academicMigration.js";
const a=await fs.readFile(new URL("../../migration/reports/empty-target-audit.json",import.meta.url),"utf8").then(JSON.parse);
const subjects=await fs.readFile(new URL("../../migration/mapping/empty-target-refresh/subject-mapping.json",import.meta.url),"utf8").then(JSON.parse);
const tests=await fs.readFile(new URL("../../migration/mapping/empty-target-refresh/test-mapping.json",import.meta.url),"utf8").then(JSON.parse);
const categoryExamMap=await fs.readFile(new URL("../../migration/reports/category-exam-id-mapping-empty-target.json",import.meta.url),"utf8").then(JSON.parse);
const m3=await fs.readFile(new URL("../../migration/plans/category-exam-plan-empty-target.json",import.meta.url),"utf8").then(JSON.parse);
const originalCategoryData=new Map(m3.categoryOperations.map(x=>[x.sourceID,x.sourceDocument]));
const originalExamData=new Map(m3.examOperations.map(x=>[x.sourceID,x.sourceDocument]));
// Deliberately synthetic question text: tests use metadata/IDs from the audit,
// NOT real question or answer content, and do not connect to Atlas.
export function fixture(){
  const source={
    categories:a.legacy.categories.map(x=>originalCategoryData.get(x.id)??{_id:x.id,name:x.name,slug:x.slug}),
    exams:a.legacy.exams.map(x=>originalExamData.get(x.id)??{_id:x.id,name:x.name,slug:x.slug,categoryID:x.categoryID}),
    tests:a.legacy.tests.map(t=>({_id:t.legacyTestID,title:t.title,test_type:t.testType,type:t.legacyType,status:t.status,examID:t.examID,duration:t.duration.value,price:t.price.value,subjects:t.subjects.map(s=>({_id:s.embeddedSubjectID,name:s.name,questions:s.questionLanguageSignals.map(q=>({_id:q.questionID,question:"Synthetic question "+q.questionID,options:["First","Second","Third","Fourth"],answer:s.invalidAnswerIndexes.some(r=>r.questionID===q.questionID)?4:1,details:"Synthetic explanation",image:null,isImage:false}))}))}))
  };
  const target={categories:m3.categoryOperations.map(x=>x.targetDocument),exams:m3.examOperations.map(x=>x.targetDocument),...Object.fromEntries(TABLES.map(k=>[k,[]]))};
  return structuredClone({source,target,mappings:{subjects:subjects.mappings,tests:tests.mappings},categoryExamMap});
}

export const mappedTests=tests.mappings;
