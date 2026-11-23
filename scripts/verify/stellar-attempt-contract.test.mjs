import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// In-memory only; no credentials, database URLs, network services or historical migrations.
let db;
const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const source='G'+'A'.repeat(55),destination='G'+'B'.repeat(55),network='Test SDF Network ; September 2015';
const insert=`INSERT INTO stellar_attempt_contract.attempts
  (owner_id,network,source,destination,hash,amount_stroops,max_fee_stroops,source_sequence,max_time)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`;
const values=()=>[owner,network,source,destination,'ab'.repeat(32),'10000001','100','12','1796000000'];
before(async()=>{db=new PGlite();await db.exec(await readFile(new URL('./fixtures/stellar-attempt-contract.sql',import.meta.url),'utf8'));});
after(async()=>{await db?.close();});
beforeEach(async()=>{await db.exec('RESET ROLE; RESET stellar_contract.owner_id; TRUNCATE stellar_attempt_contract.attempts');});
const reserve=async(v=values())=>(await db.query(insert,v)).rows[0].id;

test('preserves exact int64 amounts and rejects invalid network/amount/fee/address identities',async()=>{
 const v=values();v[5]='9223372036854775807';await reserve(v);
 assert.equal((await db.query('SELECT amount_stroops::text AS amount FROM stellar_attempt_contract.attempts')).rows[0].amount,v[5]);
 await db.exec('TRUNCATE stellar_attempt_contract.attempts');
 for(const [field,bad] of [[1,'mainnet'],[2,'invalid'],[3,'invalid'],[4,'bad'],[5,'0'],[5,'-1'],[5,'9223372036854775808'],[6,'0'],[6,'4294967296'],[7,'0'],[8,'0']]){
  const invalid=values();invalid[field]=bad;await assert.rejects(reserve(invalid));
 }
 assert.equal((await db.query('SELECT count(*)::int AS n FROM stellar_attempt_contract.attempts')).rows[0].n,0);
});
test('blocks another unresolved source even under a different owner and hash',async()=>{
 await reserve();const v=values();v[0]=other;v[4]='cd'.repeat(32);
 await assert.rejects(reserve(v),/one_unresolved_source/);
});
test('retains terminal history, permits next source attempt and never reuses a hash',async()=>{
 const id=await reserve();await db.query("UPDATE stellar_attempt_contract.attempts SET state='confirmed',ledger=42 WHERE id=$1",[id]);
 const v=values();v[4]='cd'.repeat(32);v[7]='13';await reserve(v);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM stellar_attempt_contract.attempts')).rows[0].n,2);
 const duplicate=values();duplicate[2]=destination;await assert.rejects(reserve(duplicate),/unique constraint/);
});
test('requires terminal ledger evidence shape and prevents reopening or rewriting outcomes',async()=>{
 const id=await reserve();
 await assert.rejects(db.query("UPDATE stellar_attempt_contract.attempts SET state='confirmed' WHERE id=$1",[id]));
 await assert.rejects(db.query('UPDATE stellar_attempt_contract.attempts SET ledger=42 WHERE id=$1',[id]));
 await db.query("UPDATE stellar_attempt_contract.attempts SET state='failed',ledger=42 WHERE id=$1",[id]);
 for(const change of ["state='reserved',ledger=NULL","state='confirmed'","ledger=43"]){
  await assert.rejects(db.query(`UPDATE stellar_attempt_contract.attempts SET ${change} WHERE id=$1`,[id]),/immutable/);
 }
});
test('forbids identity mutation and deletion',async()=>{
 const id=await reserve();
 for(const change of ["amount_stroops=2","max_fee_stroops=101","source_sequence=13","max_time=1",`owner_id='${other}'`,`destination='${source}'`,`hash='${'cd'.repeat(32)}'`,"created_at=created_at+interval '1 second'"]){
  await assert.rejects(db.query(`UPDATE stellar_attempt_contract.attempts SET ${change} WHERE id=$1`,[id]),/immutable/);
 }
 await assert.rejects(db.query('DELETE FROM stellar_attempt_contract.attempts WHERE id=$1',[id]),/retained/);
});
test('reader sees only synthetic owner rows and cannot mutate or release reservations',async()=>{
 const id=await reserve();await db.exec('SET ROLE stellar_contract_reader');
 try {
  assert.equal((await db.query('SELECT * FROM stellar_attempt_contract.attempts')).rows.length,0);
  await db.query("SELECT set_config('stellar_contract.owner_id',$1,false)",[other]);
  assert.equal((await db.query('SELECT * FROM stellar_attempt_contract.attempts')).rows.length,0);
  await db.query("SELECT set_config('stellar_contract.owner_id',$1,false)",[owner]);
  assert.equal((await db.query('SELECT id FROM stellar_attempt_contract.attempts')).rows[0].id,id);
  await assert.rejects(reserve(),/permission denied/);
  await assert.rejects(db.query("UPDATE stellar_attempt_contract.attempts SET state='confirmed',ledger=42 WHERE id=$1",[id]),/permission denied/);
  await assert.rejects(db.query('DELETE FROM stellar_attempt_contract.attempts WHERE id=$1',[id]),/permission denied/);
  await assert.rejects(db.exec('TRUNCATE stellar_attempt_contract.attempts'),/permission denied/);
 }finally{await db.exec('RESET ROLE');}
});
