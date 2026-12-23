import mongoose from "mongoose";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { models, validate } from "./lib/academicMigrationModels.js";
import { verifyDatabaseReadOnly,verifyTargetWriter } from "./lib/migrationConnectionGuards.js";
import { TABLES,id,digest,fingerprintSnapshot,planAcademicMigration,summarizePlan,planHash } from "./lib/academicMigration.js";

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const SOURCE="TestProUpdate", TARGET="testpro_v2_dev";
const sourceTables=["categories","exams","tests"];
const targetTables=["categories","exams",...TABLES];
const reports=path.join(ROOT,"migration/reports");
const mappingRoot=path.join(ROOT,"migration/mapping/empty-target-refresh");
const json=async file=>JSON.parse(await fs.readFile(file,"utf8"));
const output=async (file,data)=>{
  await fs.mkdir(reports,{recursive:true});
  const dest=path.join(reports,file), temp=dest+".tmp-"+process.pid;
  await fs.writeFile(temp,JSON.stringify(data,null,2)+"\n",{mode:0o600});
  await fs.rename(temp,dest);
};
const assert=(c,msg)=>{if(!c){const e=new Error(msg);e.safeMigrationMessage=true;throw e;}};
function args(argv) {
  const out={apply:false,quiesced:false,waiver:false,optionsFile:null,approval:null};
  for(const a of argv) {
    if(a==="--apply")out.apply=true;
    else if(a==="--quiesced")out.quiesced=true;
    else if(a==="--ack-no-backup")out.waiver=true;
    else if(a.startsWith("--approve-plan="))out.approval=a.slice("--approve-plan=".length);
    else if(a.startsWith("--options="))out.optionsFile=a.slice("--options=".length);
    else throw Object.assign(new Error("Unknown argument"),{safeMigrationMessage:true});
  }
  if(out.apply)assert(/^[a-f0-9]{64}$/.test(out.approval??"")&&out.quiesced&&out.waiver,"Apply requires --approve-plan=<dry-run hash> --quiesced --ack-no-backup");
  return out;
}

async function connect(uri,dbName) {
  assert(uri,"Required migration URI missing");
  const conn=mongoose.createConnection(uri,{dbName,autoIndex:false,autoCreate:false,serverSelectionTimeoutMS:15000});
  try {await conn.asPromise();assert(conn.name===dbName&&conn.db.databaseName===dbName,"Incorrect database identity");return conn;}
  catch(e){await conn.close().catch(()=>{});throw e;}
}
async function snapshot(conn,tables) {
  const result={};
  for(const table of tables)result[table]=await conn.db.collection(table).find({}).sort({_id:1}).toArray();
  return result;
}
function safeError(e) {
  if(e?.safeMigrationMessage)return e.message;
  // Never log raw driver errors or validation values (may contain credentials/content).
  const name=/^[A-Za-z0-9_]+$/.test(e?.name??"")?e.name:"Error";
  const code=/^[A-Za-z0-9_-]+$/.test(String(e?.code??""))?String(e.code):"unavailable";
  // Planner's explicit invariant errors are constant safe messages.
  const msg=String(e?.message??"");
  if(/^(Source |Duplicate mapping keys|Subject mapping coverage mismatch|Incomplete source question mapping|Invalid source |Duplicate legacy question triplet|Existing duplicate |M3 |Expected successful M3 mapping|Migration coverage failure|Unknown academic options|Invalid (priceUnit|override object|language override|record override|subject override|topic override|exam override|test type override|access type override|PYQ override|marking override|mapped topic)|Unknown test override field|Override points to unknown source record)/.test(msg))return msg;
  return name+" code="+code;
}
function counts(s) {return Object.fromEntries(Object.entries(s).map(([k,v])=>[k,v.length]));}
function sameSnapshot(a,b){return fingerprintSnapshot(a)===fingerprintSnapshot(b);}
function reportRows(plan,hash,options){
  return {sourceDatabase:SOURCE,targetDatabase:TARGET,generatedAt:new Date().toISOString(),mode:"dry-run",planSha256:hash,sourceFingerprint:plan.sourceFingerprint,targetFingerprint:plan.targetFingerprint,options,summary:summarizePlan(plan),subjectGroups:plan.catalog,questionOccurrences:plan.ledger,tests:plan.tests};
}
async function prepareCollections(conn,tables) {
  const existing=new Set((await conn.db.listCollections({}, {nameOnly:true}).toArray()).map(x=>x.name));
  for(const table of tables){
    const base=models[table];
    const model=conn.model(base.modelName,base.schema,table);
    if(!existing.has(table))await model.createCollection();
    // Create declared indexes only. Never sync/drop/rebuild existing indexes.
    await model.createIndexes();
  }
}
function markdown(report) {
  const lines=["# TestPro academic migration", "", "- Status: "+report.status, "- Source: "+SOURCE, "- Target: "+TARGET, "- Plan: "+report.planSha256,""];
  for(const [title,value] of [["Planned inserts",report.summary.plannedInserts],["Committed inserts this run",report.committed],["Target counts",report.targetAfter],["Question occurrence plan",report.summary.questionOccurrences],["Test plan",report.summary.tests],["Pending question reasons",report.summary.pendingQuestionReasons],["Pending test reasons",report.summary.pendingTestReasons]]){
    if(!value)continue;
    lines.push("## "+title,"","| Item | Count |","|---|---:|",...Object.entries(value).map(([k,v])=>"| "+k+" | "+v+" |"),"");
  }
  if(report.error)lines.push("Error: "+report.error,"");
  lines.push("All new questions, patterns and tests are drafts. Pending and draft-review records are not publish-ready. No users, attempts or OTP data were read or written.","");
  return lines.join("\n");
}

async function main() {
  const opt=args(process.argv.slice(2));
  for(const [key,val] of [["MIGRATION_SOURCE_DB",SOURCE],["MIGRATION_TARGET_DB",TARGET],["DB_NAME",TARGET]])if(process.env[key])assert(process.env[key]===val,"Unexpected "+key);
  const options=opt.optionsFile?await json(path.resolve(process.cwd(),opt.optionsFile)):{};
  const mappings={
    subjects:(await json(path.join(mappingRoot,"subject-mapping.json"))).mappings,
    tests:(await json(path.join(mappingRoot,"test-mapping.json"))).mappings
  };
  const categoryExamMap=await json(path.join(reports,"category-exam-id-mapping-empty-target.json"));
  assert(categoryExamMap.sourceDatabase===SOURCE&&categoryExamMap.targetDatabase===TARGET,"Wrong completed M3 ID mapping");
  const m3=await json(path.join(reports,"category-exam-migration-result-empty-target.json"));
  // M3 is verified by actual category and exam parent references in the planner,
  // not by trusting a report's success wording.
  assert(m3?.status==="applied"&&m3?.transaction?.status==="committed"&&m3?.verification?.passed===true&&m3?.plan?.sha256===categoryExamMap.planSha256&&m3.sourceDatabase===SOURCE&&m3.targetDatabase===TARGET,"M3 result is not a verified committed apply");
  mongoose.set("autoIndex",false);mongoose.set("autoCreate",false);
  let source, auditTarget, writer, result, plan, expected;
  try {
    source=await connect(process.env.AUDIT_MONGO_URI,SOURCE);
    auditTarget=await connect(process.env.AUDIT_MONGO_URI,TARGET);
    await verifyDatabaseReadOnly(source,SOURCE);
    await verifyDatabaseReadOnly(auditTarget,TARGET);
    const initialSource=await snapshot(source,sourceTables);
    const initialTarget=await snapshot(auditTarget,targetTables);
    console.log("Read-only source/target connections verified. Planning academic migration...");
    plan=await planAcademicMigration({source:initialSource,target:initialTarget,mappings,categoryExamMap,options,validate});
    const hash=planHash(plan,options);
    const planReport=reportRows(plan,hash,options);
    await output("academic-migration-plan.json",planReport);
    const summary=planReport.summary;
    console.log(JSON.stringify(summary,null,2));
    console.log("PLAN_SHA256="+hash);
    result={status:opt.apply?"preflight":"dry-run",planSha256:hash,summary,committed:Object.fromEntries(TABLES.map(t=>[t,0])),targetBefore:counts(initialTarget),targetAfter:counts(initialTarget),sourceFingerprintBefore:plan.sourceFingerprint,sourceFingerprintAfter:null,sourceUnchanged:null,backupWaiver:opt.apply?{acknowledged:true,scope:"explicit insert-only migration; no backups claimed"}:null};
    if(!opt.apply){
      await output("academic-migration-result.json",result);
      await fs.writeFile(path.join(reports,"academic-migration-result.md"),markdown(result),"utf8");
      console.log("DRY-RUN ONLY. No database writes. Review migration/reports/academic-migration-plan.json");
      return;
    }
    assert(opt.approval===hash,"Plan changed or approval hash does not match; run fresh dry-run");
    // Explicit apply always uses the separate target writer and refuses any
    // credential that can write to the protected legacy database.
    writer=await connect(process.env.MIGRATION_TARGET_URI,TARGET);
    await verifyTargetWriter(writer,TARGET,SOURCE);
    const writerSnapshot=await snapshot(writer,targetTables);
    assert(sameSnapshot(writerSnapshot,initialTarget),"Writer and audit target snapshots differ");
    assert(sameSnapshot(await snapshot(source,sourceTables),initialSource),"Source changed during planning");
    const hello=await writer.db.admin().command({hello:1});
    assert(hello.setName||hello.msg==="isdbgrid","Target is not transaction-capable");
    expected=Object.fromEntries(Object.entries(initialTarget).map(([k,v])=>[k,[...v]]));
    const writeTables=TABLES.filter(t=>plan.ops[t].length);
    await prepareCollections(writer,writeTables);
    assert(sameSnapshot(await snapshot(writer,targetTables),expected),"Target changed while preparing indexes");
    result.status="applying";
    await output("academic-migration-result.json",result);
    for(const table of writeTables){
      assert(sameSnapshot(await snapshot(writer,targetTables),expected),"Unexpected target changes; stop and replan");
      assert(sameSnapshot(await snapshot(source,sourceTables),initialSource),"Source changed; stop and replan");
      const items=plan.ops[table];
      for(let start=0;start<items.length;start+=100){
        const now=new Date();
        const batch=items.slice(start,start+100).map(d=>({...d,createdAt:d.createdAt??now,updatedAt:d.updatedAt??now,__v:d.__v??0}));
        const session=await writer.startSession();
        try{
          await session.withTransaction(async()=>{
            const collection=writer.db.collection(table);
            assert(await collection.countDocuments({_id:{$in:batch.map(d=>d._id)}},{session})===0,"Target ID conflict during batch");
            await collection.insertMany(batch,{session,ordered:true});
          },{readConcern:{level:"snapshot"},writeConcern:{w:"majority"},readPreference:"primary"});
        }finally{await session.endSession();}
        expected[table].push(...batch);
        result.committed[table]+=batch.length;
        await output("academic-migration-result.json",result);
      }
      const after=await snapshot(writer,targetTables);
      assert(sameSnapshot(after,expected),"Post-stage verification failed; stop without further writes");
      result.targetAfter=counts(after);
      console.log("Committed and verified "+table+": "+result.committed[table]);
      await output("academic-migration-result.json",result);
    }
    const finalTarget=await snapshot(writer,targetTables);
    assert(sameSnapshot(finalTarget,expected),"Final target verification failed");
    result.targetAfter=counts(finalTarget);
    result.sourceFingerprintAfter=fingerprintSnapshot(await snapshot(source,sourceTables));
    result.sourceUnchanged=result.sourceFingerprintAfter===plan.sourceFingerprint;
    assert(result.sourceUnchanged,"Source academic data changed during migration");
    result.status="committed_and_verified";
    result.completedAt=new Date().toISOString();
    await output("academic-migration-result.json",result);
    await fs.writeFile(path.join(reports,"academic-migration-result.md"),markdown(result),"utf8");
    console.log("Academic migration committed and verified. Remaining pending records are listed in the plan. All imported tests are drafts.");
  } catch(e) {
    const error=safeError(e);
    if(result){
      result.status="stopped";
      result.error=error;
      try { if(writer)result.targetAfter=counts(await snapshot(writer,targetTables)); }catch{}
      try { if(source&&plan){result.sourceFingerprintAfter=fingerprintSnapshot(await snapshot(source,sourceTables));result.sourceUnchanged=result.sourceFingerprintAfter===plan.sourceFingerprint;} }catch{}
      try{await output("academic-migration-result.json",result);await fs.writeFile(path.join(reports,"academic-migration-result.md"),markdown(result),"utf8");}catch{}
    }
    console.error("Migration stopped: "+error+". No source writes were attempted. If apply started, earlier committed batches may remain; run a new dry-run.");
    process.exitCode=1;
  }finally{
    await Promise.allSettled([source,auditTarget,writer].filter(Boolean).map(c=>c.close()));
  }
}
main().catch(e=>{console.error("Migration stopped: "+safeError(e));process.exitCode=1;});
