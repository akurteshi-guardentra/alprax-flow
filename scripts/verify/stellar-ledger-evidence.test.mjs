import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

// Actual SDK, pure synthetic records. No network or ledger submission.
const sdk=createRequire(import.meta.url)('@stellar/stellar-sdk');
async function load(file){
 const source=await readFile(new URL(`../../src/services/stellar/${file}`,import.meta.url),'utf8'),exports={};
 const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,require(name){assert.equal(name,'@stellar/stellar-sdk');return sdk;}},{timeout:1000});return exports;
}
const {deriveTestnetReservation}=await load('reservation-intent.ts');
const {validateDurableLedgerEvidence:validate}=await load('durable-ledger-evidence.ts');
const source=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,61)),destination=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,62));
const now=1795700000;
const transaction=()=>new sdk.TransactionBuilder(new sdk.Account(source.publicKey(),'12'),{fee:'100',networkPassphrase:sdk.Networks.TESTNET,timebounds:{minTime:0,maxTime:now+300}})
 .addOperation(sdk.Operation.payment({destination:destination.publicKey(),asset:sdk.Asset.native(),amount:'1.0000001'})).build();
function fixture(){
 const tx=transaction();const intent=deriveTestnetReservation(tx.toXDR(),{source:source.publicKey(),destination:destination.publicKey(),amount:'1.0000001',maxFeeStroops:'200'},now);
 tx.sign(source);return{intent,record:{hash:intent.hash,ledger_attr:42,successful:true,envelope_xdr:tx.toXDR()}};
}
test('signed SDK envelope binds durable intent for either explicit ledger outcome',()=>{
 for(const successful of [true,false]){
  const {intent,record}=fixture();record.successful=successful;
  const result=validate(intent,record);assert.ok(result);assert.equal(result.state,successful?'confirmed':'failed');assert.equal(result.ledger,42);assert.equal(result.hash,intent.hash);assert.ok(Object.isFrozen(result));
 }
});
test('rejects missing, malformed and ambiguous observations without terminal evidence',()=>{
 const {intent,record}=fixture();
 for(const bad of [null,[],{},'error',{...record,successful:'true'},{...record,successful:undefined},
  ...[null,0,-1,1.5,'42',NaN,2147483648].map(ledger_attr=>({...record,ledger_attr})),
  ...['','bad','x'.repeat(16385)].map(envelope_xdr=>({...record,envelope_xdr})),{...record,hash:'cd'.repeat(32)}])assert.equal(validate(intent,bad),null);
});
test('rejects every altered durable binding, malformed amount and unsupported network',()=>{
 const {intent,record}=fixture();
 for(const [key,value] of [['network',sdk.Networks.PUBLIC],['source',destination.publicKey()],['destination',source.publicKey()],
  ['hash','cd'.repeat(32)],['amountStroops','10000002'],['amountStroops','0'],['amountStroops','9223372036854775808'],
  ['maxFeeStroops','99'],['maxFeeStroops','4294967296'],['sourceSequence','14'],['maxTime',String(now+299)]])assert.equal(validate({...intent,[key]:value},record),null,key);
});
test('rejects different real envelope and fee-bump envelope even with matching claimed hash',()=>{
 const {intent,record}=fixture();
 const different=transaction();different.addSignature(destination.publicKey(),Buffer.from(destination.sign(different.hash())).toString('base64'));
 // Signatures do not change transaction identity; ledger transport must establish provenance.
 assert.ok(validate(intent,{...record,envelope_xdr:different.toXDR()}));
 const bumped=sdk.TransactionBuilder.buildFeeBumpTransaction(source,'200',different,sdk.Networks.TESTNET);
 assert.equal(validate(intent,{...record,envelope_xdr:bumped.toXDR()}),null);
 const other=new sdk.TransactionBuilder(new sdk.Account(source.publicKey(),'13'),{fee:'100',networkPassphrase:sdk.Networks.TESTNET}).addOperation(sdk.Operation.payment({destination:destination.publicKey(),asset:sdk.Asset.native(),amount:'1'})).setTimeout(300).build();
 assert.equal(validate(intent,{...record,envelope_xdr:other.toXDR()}),null);
});

test('rejects negative subunit SDK amount even when claimed hash and positive stored magnitude match',()=>{
 const {intent,record}=fixture();
 // Construct hostile XDR directly because the SDK builder rejects negative inputs.
 const tx=transaction(),raw=Buffer.from(tx.toEnvelope().toXdr());
 // The amount is the only 10000001-stroop int64 in this envelope.
 const positive=Buffer.alloc(8);positive.writeBigInt64BE(10000001n);
 const offset=raw.indexOf(positive);assert.ok(offset>0);assert.equal(raw.indexOf(positive,offset+1),-1);
 raw.writeBigInt64BE(-1n,offset);
 const envelope=raw.toString('base64');
 const parsed=sdk.TransactionBuilder.fromXDR(envelope,sdk.Networks.TESTNET);
 assert.equal(parsed.operations[0].amount,'-0.0000001');
 const hash=Buffer.from(parsed.hash()).toString('hex');
 assert.equal(validate({...intent,hash,amountStroops:'1'},{...record,hash,envelope_xdr:envelope}),null);
});
