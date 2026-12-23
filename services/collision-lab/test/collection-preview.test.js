import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CollectionPreviewBuffer } from '../dist/collection-preview.js';
import { collect } from '../dist/collector.js';
import { Simulation } from '../dist/simulation.js';

test('preview stays bounded, preserves episode boundaries and never changes collector records',()=>{
 const sim=new Simulation();const buffer=new CollectionPreviewBuffer(sim.world,sim.config);
 const records=[...collect({seed:42,episodes:8,maxActions:100,persistence:.65})].filter(e=>e.type==='step').map(e=>e.record);
 const original=JSON.stringify(records);
 for(const step of records)buffer.step(step);
 const snapshot=buffer.snapshot();
 assert.ok(snapshot.trails.length<=3);
 assert.ok(snapshot.trails.every(t=>t.points.length<=512));
 assert.equal(snapshot.current,records.at(-1));
 assert.deepEqual(snapshot.trails.at(-1).points.at(-1),records.at(-1).nextObservation.state.position);
 assert.equal(JSON.stringify(records),original);
 // Long episodes are decimated rather than growing without bound.
 for(let i=0;i<10000;i++)buffer.step(records.at(-1));
 assert.ok(buffer.snapshot().trails.every(t=>t.points.length<=512));
});

test('IPC telemetry has intermediate updates and leaves saved decisions identical', {timeout:120000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'collision-preview-'));
 async function run(name,ipc){
  const previews=[];const child=spawn(process.execPath,['dist/cli.js','--out',join(root,name),'--episodes','1000','--max-actions','50','--seed','42','--decisions-only'],{stdio:ipc?['ignore','pipe','pipe','ipc']:['ignore','pipe','pipe']});
  let errors='';child.stderr.on('data',b=>errors+=b);child.stdout.resume();
  if(ipc)child.on('message',m=>{if(m.type==='collection-preview')previews.push(m.preview)});
  await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(Error(errors)))});
  return previews;
 }
 try{
  const previews=await run('live',true);await run('plain',false);
  assert.ok(previews.length>2,'collection emits intermediate frames, not just start and end');
  assert.ok(previews.some(p=>p.completed>0&&p.completed<1000));
  assert.equal(previews.at(-1).completed,1000);
  assert.ok(previews.every(p=>p.trails.length<=3&&p.trails.every(t=>t.points.length<=512)));
  for(const file of ['decisions.jsonl','episodes.jsonl','decisions.csv'])assert.equal(await readFile(join(root,'live',file),'utf8'),await readFile(join(root,'plain',file),'utf8'));
 }finally{await rm(root,{recursive:true,force:true})}
});
