import Subject from "../../models/v2/Subject.js";
import Topic from "../../models/v2/Topic.js";
import Question from "../../models/v2/Question.js";
import ExamPattern from "../../models/v2/ExamPattern.js";
import TestV2 from "../../models/v2/Test.js";

export const models={subjects:Subject,topics:Topic,questions_v2:Question,exam_patterns:ExamPattern,tests_v2:TestV2};

export async function validate(table,raw) {
  const doc=new models[table](raw);
  try {await doc.validate();}
  catch(e){throw Object.assign(new Error("Schema validation failed"),{validationPaths:Object.keys(e.errors??{}).map(k=>k.replace(/[^a-zA-Z0-9_.]/g,"")).sort()});}
  return omitUndefined(doc.toObject({depopulate:true,transform:false,virtuals:false}));
}

function omitUndefined(v){
  if(v==null||typeof v!=="object"||v instanceof Date||v.toHexString)return v;
  if(Array.isArray(v))return v.map(omitUndefined);
  return Object.fromEntries(Object.entries(v).filter(([,x])=>x!==undefined).map(([k,x])=>[k,omitUndefined(x)]));
}
