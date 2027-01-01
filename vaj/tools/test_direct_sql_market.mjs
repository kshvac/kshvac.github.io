import test from 'node:test';
import assert from 'node:assert/strict';
import {MINUTE,HALF_HOUR,readDirectSQL,readMarket,readLimitFills,alignedTimeWindow,viewWindow,lineSegments} from '../digitalx-market.js';
const end=1798768800000, now=end+MINUTE+43000;
function fixture(length=182){
  const rows=Array.from({length},(_,i)=>({
    timestamp:end-(length-1-i)*MINUTE,
    close:i===length-1?100:i===length-2?99:100,
    quality:'ACTUAL'
  }));
  return {schema:'DIGITALX_DIRECT_SQL_PUBLIC_V1',source:'DIRECT_RAW_SQL',cutoff:end,generated_at:new Date(now).toISOString(),coins:{BTC:rows,WLD:rows.map(r=>({...r}))}};
}
function parse(f){return readDirectSQL(JSON.stringify(f),now);}
test('both market series use close times, exact negative to zero crossing',()=>{
  const p=parse(fixture());assert.equal(p.market.BTC.at(-1).side,'BUY');
  assert.deepEqual(p.market.BTC,p.market.WLD);
  assert.equal(p.market.BTC.at(-1).time,end+MINUTE);
  const axis=alignedTimeWindow(p.market.BTC,3);
  assert.equal(axis.end-axis.start,3*60*MINUTE+HALF_HOUR);
  const view=viewWindow(p.market.BTC,[],3,MINUTE,now,axis);
  assert.equal(view.events.at(-1).kind,'signal');
});
test('zero to positive is not a new BUY; positive to zero is SELL',()=>{
  let f=fixture();
  for(const rows of Object.values(f.coins)){rows.at(-2).close=100;rows.at(-1).close=101;}
  assert.equal(parse(f).market.BTC.at(-1).side,null);
  f=fixture();
  for(const rows of Object.values(f.coins))rows.at(-2).close=101;
  assert.equal(parse(f).market.BTC.at(-1).side,'SELL');
});
test('unknown data shown as gap, never trusted price',()=>{
  let f=fixture();
  for(const rows of Object.values(f.coins)){rows.at(-1).quality='UNKNOWN_GAP';rows.at(-1).close=null;}
  const p=parse(f);assert.equal(p.market.BTC.at(-1).price,null);
  assert.equal(p.market.BTC.at(-1).v,null);
  assert.equal(p.market.BTC.at(-1).side,null);
  f.coins.BTC.at(-1).close=100;
  assert.throws(()=>parse(f),/분봉 오류/);
});
test('malformed, future, private fields, mismatched coins rejected',()=>{
  const a=fixture();a.balances={KRW:1000};assert.throws(()=>parse(a),/계약 불일치/);
  const b=fixture();b.cutoff+=MINUTE;assert.throws(()=>parse(b),/계약 불일치/);
  const c=fixture();c.coins.WLD.splice(1,1);assert.throws(()=>parse(c),/불일치/);
  const d=fixture();d.coins.BTC[1].orderId='private';assert.throws(()=>parse(d),/분봉 오류/);
});
test('24h mode and quality verified no-trade, historical typed limit only',()=>{
  const p=parse(fixture(1500)),axis=alignedTimeWindow(p.market.BTC,24);
  const view=viewWindow(p.market.BTC,[],24,MINUTE,now,axis);
  assert.equal(view.visible.length,1441);
  assert.equal(view.events.filter(e=>e.kind==='fill').length,0);
  const f=fixture();f.coins.BTC[1].quality='VERIFIED_NO_TRADE';assert.equal(parse(f).market.BTC[1].price,100);
  assert.throws(()=>readLimitFills('timestamp,side\n1798768800000,BUY'),/미게시/);
});
test('archive CSV still reads, old source not accepted as new schema',()=>{
  const rows=readMarket('timestamp,close,source,quality\n'+end+',100,DIGITALX,ACTUAL',now);
  assert.equal(rows[0].price,100);
  assert.throws(()=>readDirectSQL('timestamp,close\n'+end+',100',now));
});
