import test from 'node:test';
import assert from 'node:assert/strict';
import {MINUTE,readDirectSQL,viewWindow,alignedTimeWindow} from '../digitalx-market.js';
const end=1798768800000,now=end+MINUTE+43000;
const series=(len,last=end)=>Array.from({length:len},(_,i)=>({timestamp:last-(len-1-i)*MINUTE,close:100,quality:'ACTUAL'}));
function doc(eth){
  const d={schema:'DIGITALX_DIRECT_SQL_PUBLIC_V1',source:'DIRECT_RAW_SQL',cutoff:end,generated_at:new Date(now).toISOString(),coins:{BTC:series(182),WLD:series(182)}};
  if(eth)d.coins.ETH=eth;
  return d;
}
function parse(d){return readDirectSQL(JSON.stringify(d),now);}
test('legacy DU09 two-coin snapshot remains valid, no fabricated ETH',()=>{
  const p=parse(doc());assert.equal(p.market.ETH,undefined);assert.equal(p.market.BTC.length,182);
});
test('ETH independent short history, exact timestamp and gap',()=>{
  const eth=series(40);eth.at(-1).quality='UNKNOWN_GAP';eth.at(-1).close=null;
  const p=parse(doc(eth));assert.equal(p.market.ETH.length,40);
  assert.equal(p.market.ETH.at(-1).price,null);
  assert.equal(p.market.BTC.at(-1).time,end+MINUTE);
  const axis=alignedTimeWindow(p.market.ETH,3);
  assert.equal(axis.origin,end);
  assert.equal(viewWindow(p.market.ETH,[],3,MINUTE,now,axis).events.filter(r=>r.kind==='fill').length,0);
});
test('ETH stale history anchored to own last observed time',()=>{
  const eth=series(40,end-5*MINUTE);
  const p=parse(doc(eth));assert.equal(alignedTimeWindow(p.market.ETH,24).origin,end-4*MINUTE);
});
test('reject ETH unknown or extra private fields, reject new unsupported symbol',()=>{
  let rows=series(40);rows[0].account=1;assert.throws(()=>parse(doc(rows)));
  rows=series(40);rows[0].quality='UNKNOWN_GAP';assert.throws(()=>parse(doc(rows)));
  let d=doc();d.coins.XRP=series(40);assert.throws(()=>parse(d));
});

test('actual marker time, direction, distinct from V30 signals and no private fields',()=>{
  const d=doc(series(182));d.fills={BTC:[{timestamp:end-30000,side:'BUY'}],WLD:[],ETH:[{timestamp:end-12000,side:'SELL'}]};
  const p=parse(d);assert.deepEqual(p.fills.BTC,[{time:end-30000,side:'BUY',price:null,kind:'fill'}]);
  const v=viewWindow(p.market.BTC,p.fills.BTC,3,MINUTE,now,alignedTimeWindow(p.market.BTC,3));
  assert(v.events.some(e=>e.kind==='fill'&&e.time===end-30000));
  assert.equal(parse(doc()).fills,null);
  d.fills.BTC[0].qty=1;assert.throws(()=>parse(d),/체결/);delete d.fills.BTC[0].qty;
  d.fills.BTC[0].timestamp=now+1;assert.throws(()=>parse(d),/체결/);
});
